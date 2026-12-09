import {
  Inject,
  Injectable,
  type BeforeApplicationShutdown,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { type ConfigType } from '@nestjs/config';
import { BROKER, DATABASE } from '@wdp/common';
import {
  type Database,
  KyselyEventPurger,
  KyselyOutboxStore,
  KyselyReplayOutboxStore,
  type OutboxEvent,
  OutboxRelay,
  type OutboxStore,
  PartialPublishError,
  RelayLoop,
} from '@wdp/core';
import {
  type BrokerConnection,
  ConfirmPublisher,
  declareEventTopology,
} from '@wdp/messaging';
import { eventLogContext } from '@wdp/observability';
import { Kysely } from 'kysely';
import { BrokerEventPublisher } from './broker-event-publisher.js';
import { relayConfig } from './config/relay.config.js';

/**
 * Owns the relay's lifecycle. Nest runs each shutdown phase for the whole app
 * before the next, which is what makes the stop graceful: the loop stops
 * first (onModuleDestroy), then the relay's channel closes
 * (beforeApplicationShutdown), and only then does `@wdp/common` close the
 * connections (onApplicationShutdown).
 *
 * It also runs the retention purge, a second loop on the same database: once
 * at boot, then every purge interval, a batch at a time until nothing is due.
 * It stops with the relay loop.
 */
@Injectable()
export class RelayRunner
  implements OnApplicationBootstrap, OnModuleDestroy, BeforeApplicationShutdown
{
  private readonly logger = new Logger(RelayRunner.name);
  private loop: RelayLoop | undefined;
  private replayLoop: RelayLoop | undefined;
  private purgeLoop: RelayLoop | undefined;
  private confirmChannel: { close(): Promise<void> } | undefined;

  constructor(
    @Inject(DATABASE) private readonly db: Kysely<Database>,
    @Inject(BROKER) private readonly broker: BrokerConnection,
    @Inject(relayConfig.KEY)
    private readonly config: ConfigType<typeof relayConfig>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    // Declared here so the relay works against a fresh broker.
    const setup = await this.broker.createChannel();
    const names = await declareEventTopology(setup, {
      namespace: this.config.brokerNamespace,
    });
    await setup.close();

    const channel = await this.broker.createConfirmChannel();
    this.confirmChannel = channel;
    const publisher = new BrokerEventPublisher(
      new ConfirmPublisher(channel, {
        confirmTimeoutMs: this.config.confirmTimeoutMs,
      }),
      names,
    );
    this.loop = this.startOutbox(new KyselyOutboxStore(this.db), publisher);
    // Replays have their own outbox and go out the same way, on the same
    // channel, so a replay is as durable once accepted as an event.
    this.replayLoop = this.startOutbox(
      new KyselyReplayOutboxStore(this.db),
      publisher,
    );
    this.logger.log('relay started', {
      batch_size: this.config.batchSize,
      poll_interval_ms: this.config.pollIntervalMs,
    });

    this.purgeLoop = this.startPurge();
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([
      this.loop?.stop(),
      this.replayLoop?.stop(),
      this.purgeLoop?.stop(),
    ]);
    this.logger.log('relay stopped');
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.confirmChannel?.close();
  }

  private startOutbox(
    store: OutboxStore,
    publisher: BrokerEventPublisher,
  ): RelayLoop {
    const relay = new OutboxRelay(store, publisher, {
      batchSize: this.config.batchSize,
      onPublished: (events) => {
        for (const event of events) {
          this.logger.debug('event published', logContextOf(event));
        }
      },
    });
    const loop = new RelayLoop(relay, {
      batchSize: this.config.batchSize,
      pollIntervalMs: this.config.pollIntervalMs,
      errorBackoffMs: this.config.errorBackoffMs,
      onError: (error) => this.report(error),
    });
    loop.start();
    return loop;
  }

  /**
   * The relay loop's contract is what a batched purge needs: a full batch
   * runs again at once, so a backlog drains, and a short one sleeps until the
   * next run.
   */
  private startPurge(): RelayLoop {
    const { purge } = this.config;
    const purger = new KyselyEventPurger(this.db, {
      retentionMs: purge.retentionMs,
      batchSize: purge.batchSize,
    });
    const loop = new RelayLoop(
      {
        runOnce: async () => {
          const count = await purger.purgeBatch();
          if (count > 0) {
            this.logger.log('events purged', { count });
          }
          return count;
        },
      },
      {
        batchSize: purge.batchSize,
        pollIntervalMs: purge.intervalMs,
        errorBackoffMs: purge.errorBackoffMs,
        onError: (error) =>
          this.logger.error(
            'event purge failed',
            error instanceof Error ? error.stack : String(error),
          ),
      },
    );
    loop.start();
    return loop;
  }

  private report(error: unknown): void {
    if (error instanceof PartialPublishError) {
      // One line per event, so each shows up in its own event's trace.
      for (const failure of error.failures) {
        this.logger.warn('event could not be published, will retry', {
          ...eventLogContext(failure),
          error: String(failure.error),
        });
      }
      return;
    }
    this.logger.error(
      'relay run failed',
      error instanceof Error ? error.stack : String(error),
    );
  }
}

/** A replay is logged under its event, with its own id beside it. */
function logContextOf(event: OutboxEvent) {
  return eventLogContext({
    eventId: event.eventId,
    tenantId: event.tenantId,
    replayId: event.replay?.replayId,
  });
}
