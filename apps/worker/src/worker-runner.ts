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
  type AttemptOutcome,
  type Database,
  CircuitDeferralBudget,
  DeliveryAttempt,
  type EndpointCircuit,
  type EndpointSlots,
  FailOpenCircuitBreaker,
  FailOpenEndpointLimiter,
  KyselyEndpointTargetLookup,
  LaneRouter,
  MAX_ATTEMPTS,
  type MongoAttemptLog,
  RetryPolicy,
  SafeHttpClient,
  type SecretOpener,
  SignatureService,
  SsrfGuard,
} from '@wdp/core';
import {
  type BrokerConnection,
  ConfirmPublisher,
  Consumer,
  declareAttemptFeedTopology,
  declareRetryTopology,
  MalformedMessageError,
  RequeueError,
} from '@wdp/messaging';
import {
  type DeliveryMetrics,
  deliveryLogContext,
  messageLogContext,
} from '@wdp/observability';
import type { ConsumeMessage } from 'amqplib';
import { Kysely } from 'kysely';
import { AttemptFeedPublisher } from './attempt-feed-publisher.js';
import { attemptObservation } from './attempt-metrics.js';
import { BrokerRetryPublisher } from './broker-retry-publisher.js';
import { workerConfig } from './config/worker.config.js';
import { JobMessageHandler } from './job-message-handler.js';
import { type RetryHandled, RetryHandler } from './retry-handler.js';
import {
  ATTEMPT_LOG,
  CIRCUIT_BREAKER,
  DELIVERY_METRICS,
  ENDPOINT_LIMITER,
  SECRET_OPENER,
} from './tokens.js';

/**
 * Owns the worker's lifecycle. Nest runs each shutdown phase for the whole app
 * before the next, which is what makes the stop graceful: the consumers stop
 * first (onModuleDestroy), finishing the jobs they already hold, then the
 * worker's channels close (beforeApplicationShutdown), and only then does
 * `@wdp/common` close the connections (onApplicationShutdown).
 */
@Injectable()
export class WorkerRunner
  implements OnApplicationBootstrap, OnModuleDestroy, BeforeApplicationShutdown
{
  private readonly logger = new Logger(WorkerRunner.name);
  private readonly consumers: Consumer[] = [];
  private readonly channels: { close(): Promise<void> }[] = [];

  constructor(
    @Inject(DATABASE) private readonly db: Kysely<Database>,
    @Inject(BROKER) private readonly broker: BrokerConnection,
    @Inject(ATTEMPT_LOG) private readonly attemptLog: MongoAttemptLog,
    @Inject(CIRCUIT_BREAKER) private readonly breaker: EndpointCircuit,
    @Inject(ENDPOINT_LIMITER) private readonly limiter: EndpointSlots,
    @Inject(SECRET_OPENER) private readonly secrets: SecretOpener,
    @Inject(DELIVERY_METRICS) private readonly metrics: DeliveryMetrics,
    @Inject(workerConfig.KEY)
    private readonly config: ConfigType<typeof workerConfig>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    // Before any consumer starts, so no attempt is logged ahead of its
    // indexes and an unreachable Mongo stops the worker at boot, not on the
    // first delivery.
    await this.attemptLog.ensureIndexes();

    // The retry queues' delays come from the policy, which is what makes a
    // retry always have a queue to go to. Declared here so the worker works
    // against a fresh broker.
    const policy = new RetryPolicy({
      timeScale: this.config.timeScale,
      minDelayMs: this.config.retryMinDelayMs,
      circuitDeferralBudgetMs: this.config.circuitDeferralBudgetMs,
    });
    const setup = await this.broker.createChannel();
    const names = await declareRetryTopology(setup, {
      laneCount: this.config.laneCount,
      retryDelaysMs: policy.delays(),
      parkDelayMs: policy.parkDelayMs,
      circuitParkDelaysMs: policy.circuitParkDelays(),
      namespace: this.config.brokerNamespace,
    });
    // Declared by the gateways too; a publish to a missing exchange would
    // close the feed's channel.
    await declareAttemptFeedTopology(setup, {
      namespace: this.config.brokerNamespace,
    });
    await setup.close();

    // The dashboard's live feed, on a channel of its own: best effort, so a
    // problem there never reaches the channels that carry the jobs.
    const feedChannel = await this.broker.createChannel();
    this.channels.push(feedChannel);
    const feed = new AttemptFeedPublisher(feedChannel, names, (problem) =>
      this.logger.warn('live attempt feed unavailable', {
        error: errorText(problem),
      }),
    );

    // One guard supplies both checks: the connect-time lookup for names and
    // the host check for IP literals, which never reach the lookup. In public
    // mode the allowlist is all it lets through.
    const guard = new SsrfGuard({
      allowHosts: this.config.ssrfAllowHosts,
      allowHostsOnly: this.config.ssrfAllowHostsOnly,
    });
    // A Redis error never stops a delivery: the call goes ahead as if the
    // circuit were closed, and the error is logged.
    const breaker = new FailOpenCircuitBreaker(
      this.breaker,
      (error, { operation, endpointId }) =>
        this.logger.warn('circuit breaker unavailable, failing open', {
          endpoint_id: endpointId,
          operation,
          error: errorText(error),
        }),
    );
    // Likewise for the limiter: a call it cannot decide on goes ahead, and a
    // slot it cannot give back is left to its lease.
    const limiter = new FailOpenEndpointLimiter(
      this.limiter,
      (error, { operation, endpointId }) =>
        this.logger.warn('endpoint limiter unavailable, failing open', {
          endpoint_id: endpointId,
          operation,
          error: errorText(error),
        }),
    );
    // A failed attempt is logged, then its retry is published and confirmed,
    // and only then does the consumer ack (see `RetryHandler`).
    const retryChannel = await this.broker.createConfirmChannel();
    this.channels.push(retryChannel);
    const handler = new RetryHandler(
      new JobMessageHandler(
        // An attempt parked on an open circuit for longer than its budget is
        // counted as failed, so an endpoint that never recovers cannot keep
        // its jobs circulating.
        new CircuitDeferralBudget(
          new DeliveryAttempt({
            lookup: new KyselyEndpointTargetLookup(this.db, this.secrets),
            client: new SafeHttpClient({
              lookup: guard.lookup,
              hostCheck: (hostname) => guard.blockedHostReason(hostname),
            }),
            breaker,
            limiter,
            signatures: new SignatureService(),
            now: () => new Date(),
          }),
          policy.circuitDeferralBudgetMs,
        ),
        this.attemptLog,
        () => new Date(),
        // Counted and published once logged, so the metrics and the live
        // feed match the attempt log.
        (attempt, outcome) => {
          const observation = attemptObservation(attempt, outcome);
          if (observation) this.metrics.recordAttempt(observation);
          feed.publish(attempt);
        },
      ),
      new BrokerRetryPublisher(
        new ConfirmPublisher(retryChannel),
        names,
        new LaneRouter(this.config.laneCount),
      ),
      { policy, rng: Math.random, maxAttempts: MAX_ATTEMPTS },
    );

    // One channel per queue: the prefetch limit belongs to the channel, so each
    // lane gets its own and a busy lane cannot starve the others. The retries
    // come back through `retry.ready`, with a prefetch of their own.
    const consume = async (queue: string, prefetch: number) => {
      const channel = await this.broker.createChannel();
      this.channels.push(channel);
      this.consumers.push(
        await Consumer.start(
          channel,
          queue,
          async (message) => {
            this.logHandled(await handler.handle(message));
          },
          {
            prefetch,
            onHandlerError: (error, message) => this.report(error, message),
          },
        ),
      );
    };
    for (let lane = 0; lane < this.config.laneCount; lane++) {
      await consume(names.laneQueue(lane), this.config.prefetch);
    }
    await consume(names.retryReadyQueue, this.config.retryPrefetch);
    this.logger.log('worker started', {
      lane_count: this.config.laneCount,
      prefetch: this.config.prefetch,
      retry_prefetch: this.config.retryPrefetch,
      time_scale: this.config.timeScale,
      circuit_deferral_budget_ms: this.config.circuitDeferralBudgetMs,
    });
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all(this.consumers.map((consumer) => consumer.stop()));
    this.logger.log('worker stopped');
  }

  async beforeApplicationShutdown(): Promise<void> {
    await Promise.all(this.channels.map((channel) => channel.close()));
  }

  private logHandled({ job, outcome, next }: RetryHandled): void {
    const context = deliveryLogContext(job);
    if (outcome.kind === 'delivered') {
      this.logger.debug('delivery attempt succeeded', {
        ...context,
        status: outcome.status,
        latency_ms: outcome.latencyMs,
      });
      return;
    }
    if (outcome.kind === 'skipped') {
      this.logger.warn('delivery skipped', {
        ...context,
        ...describe(outcome),
      });
      return;
    }
    if (outcome.kind === 'deferred') {
      // Debug: an open circuit or a busy endpoint defers its jobs over and
      // over, until it closes or frees up.
      this.logger.debug('delivery deferred, job parked', {
        ...context,
        reason: outcome.reason,
        ...(next.kind === 'parked' ? { park_delay_ms: next.delayMs } : {}),
      });
      return;
    }
    this.logger.warn(
      next.kind === 'retry'
        ? 'delivery attempt failed, retry scheduled'
        : 'delivery attempt failed, attempts exhausted, dead-lettered',
      {
        ...context,
        ...describe(outcome),
        ...(next.kind === 'retry'
          ? { next_attempt_no: next.attemptNo, retry_delay_ms: next.delayMs }
          : {}),
      },
    );
  }

  /**
   * Only a handler that threw reaches here. The consumer dead-letters the
   * message for it, except after a `RequeueError`, which keeps it queued.
   */
  private report(error: unknown, message: ConsumeMessage): void {
    // The body may be what failed, so the job is named from the message's
    // properties, which every publisher of a job sets: the message id is the
    // delivery id, and the correlation id the event id.
    const { message_id: deliveryId, ...event } = messageLogContext(
      message.properties,
    );
    const context = {
      ...event,
      ...(deliveryId !== undefined && { delivery_id: deliveryId }),
    };
    if (error instanceof MalformedMessageError) {
      this.logger.warn('malformed delivery message dead-lettered', {
        ...context,
        reason: error.message,
      });
      return;
    }
    if (error instanceof RequeueError) {
      // The attempt was made but its retry or dead letter could not be parked,
      // so the job goes back to its queue and is tried again: a duplicate,
      // never a loss. The message says which of the two it was.
      this.logger.error('could not park the failed job, job requeued', {
        ...context,
        reason: error.message,
        error: errorText(error.cause ?? error),
      });
      return;
    }
    this.logger.error('unexpected error while delivering, dead-lettered', {
      ...context,
      error: errorText(error),
    });
  }
}

function describe(
  outcome: Extract<AttemptOutcome, { kind: 'failed' | 'skipped' }>,
) {
  return outcome.kind === 'failed'
    ? {
        failure: outcome.failure,
        status: outcome.status,
        error: outcome.error,
        latency_ms: outcome.latencyMs,
      }
    : { reason: outcome.reason };
}

function errorText(error: unknown): string {
  return error instanceof Error
    ? (error.stack ?? error.message)
    : String(error);
}
