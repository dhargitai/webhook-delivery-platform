import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { BROKER } from '@wdp/common';
import {
  attemptLoggedSchema,
  attemptRoutingKey,
  type BrokerConnection,
  Consumer,
  declareAttemptFeedTopology,
  decodeMessage,
  MalformedMessageError,
} from '@wdp/messaging';
import { messageLogContext } from '@wdp/observability';
import type { Channel, ConsumeMessage } from 'amqplib';
import { type Observable, Subject } from 'rxjs';
import {
  batchPerTenant,
  LIVE_FEED_MAX_BATCH,
  LIVE_FEED_WINDOW_MS,
  type TenantAttempt,
  type TenantBatch,
} from './batch-per-tenant.js';
import { gatewayConfig } from './config/gateway.config.js';
import { TenantBindings } from './tenant-bindings.js';

/**
 * Bounds the gateway's queue: past this many waiting attempts the oldest are
 * dropped, so a gateway that falls behind cannot fill the broker. The feed is
 * best effort; a dashboard catches up through `GET /v1/attempts`.
 */
const QUEUE_MAX_LENGTH = 10_000;
/** Attempts in flight from the broker to this gateway at once. */
const PREFETCH = 200;

/**
 * The live attempt feed of the tenants connected to this gateway: a queue of
 * its own, bound per connected tenant, batched per tenant for its room.
 */
@Injectable()
export class AttemptFeed
  implements OnApplicationBootstrap, OnModuleDestroy, BeforeApplicationShutdown
{
  private readonly logger = new Logger(AttemptFeed.name);
  private readonly attempts = new Subject<TenantAttempt>();
  private readonly released = new Subject<string>();
  private channel: Channel | null = null;
  private consumer: Consumer | null = null;
  private bindings: TenantBindings | null = null;

  /** Each tenant's attempts, in batches for its room. */
  readonly batches$: Observable<TenantBatch> = batchPerTenant(this.attempts, {
    windowMs: LIVE_FEED_WINDOW_MS,
    maxBatch: LIVE_FEED_MAX_BATCH,
    released$: this.released,
  });

  constructor(
    @Inject(BROKER) private readonly broker: BrokerConnection,
    @Inject(gatewayConfig.KEY)
    private readonly config: ConfigType<typeof gatewayConfig>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const channel = await this.broker.createChannel();
    this.channel = channel;
    const names = await declareAttemptFeedTopology(channel, {
      namespace: this.config.brokerNamespace,
    });
    // Named by the broker, and gone with this gateway's connection: exclusive
    // (so classic, not quorum) and never durable, since what it would keep
    // across a restart is stale by then.
    const { queue } = await channel.assertQueue('', {
      exclusive: true,
      autoDelete: true,
      durable: false,
      arguments: {
        'x-max-length': QUEUE_MAX_LENGTH,
        'x-overflow': 'drop-head',
      },
    });
    this.bindings = new TenantBindings(
      channel,
      { queue, exchange: names.attemptsExchange },
      (tenantId) => this.released.next(tenantId),
    );
    this.consumer = await Consumer.start(
      channel,
      queue,
      async (message) => this.receive(message),
      {
        prefetch: PREFETCH,
        // The queue has no dead-letter exchange: a rejected message is gone.
        onHandlerError: (error, message) =>
          this.logger.warn('live attempt dropped', {
            ...messageLogContext(message.properties),
            reason: error instanceof Error ? error.message : String(error),
          }),
      },
    );
  }

  /** Starts the tenant's feed here; resolves once its attempts are bound. */
  async join(tenantId: string): Promise<void> {
    await this.started().join(tenantId);
  }

  /** Stops the tenant's feed here once its last socket has left. */
  async leave(tenantId: string): Promise<void> {
    await this.started().leave(tenantId);
  }

  async onModuleDestroy(): Promise<void> {
    await this.consumer?.stop();
    // Ends every tenant's group, so what is buffered goes out first.
    this.attempts.complete();
    this.released.complete();
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.channel?.close();
  }

  private async receive(message: ConsumeMessage): Promise<void> {
    const { tenantId, attempt } = decodeMessage(
      message.content,
      attemptLoggedSchema,
    );
    // The room comes from the body, the binding from the routing key: a
    // message where they disagree is not pushed to either tenant.
    if (message.fields.routingKey !== attemptRoutingKey(tenantId)) {
      throw new MalformedMessageError(
        `routed as ${message.fields.routingKey} but names another tenant`,
      );
    }
    this.attempts.next({ tenantId, attempt });
  }

  private started(): TenantBindings {
    if (this.bindings === null) {
      throw new Error('the live attempt feed has not started');
    }
    return this.bindings;
  }
}
