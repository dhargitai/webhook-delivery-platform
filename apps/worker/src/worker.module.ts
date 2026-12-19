import { Logger, Module } from '@nestjs/common';
import { ConfigModule, type ConfigType } from '@nestjs/config';
import {
  BROKER,
  BrokerModule,
  DATABASE,
  DatabaseModule,
  MONGO,
  MongoModule,
  REDIS,
  RedisModule,
} from '@wdp/common';
import {
  CachedSecretOpener,
  CircuitBreaker,
  countOpenCircuits,
  countUnpublished,
  type Database,
  EndpointLimiter,
  EnvKeyProvider,
  MongoAttemptLog,
  SecretCipher,
} from '@wdp/core';
import {
  type BrokerConnection,
  readQueueDepths,
  topologyNames,
} from '@wdp/messaging';
import {
  createDeliveryMetrics,
  createMetricsRegistry,
  type MetricsRegistry,
} from '@wdp/observability';
import type { Redis } from 'ioredis';
import type { Kysely } from 'kysely';
import type { MongoClient } from 'mongodb';
import { envSchema } from './config/env.schema.js';
import { workerConfig } from './config/worker.config.js';
import { MetricsController } from './metrics.controller.js';
import { ChaosController } from './chaos.controller.js';
import { ProcessKiller, SigkillProcessKiller } from './process-killer.js';
import { StatusController } from './status.controller.js';
import {
  ATTEMPT_LOG,
  CIRCUIT_BREAKER,
  DELIVERY_METRICS,
  ENDPOINT_LIMITER,
  METRICS_REGISTRY,
  SECRET_OPENER,
} from './tokens.js';
import { WorkerRunner } from './worker-runner.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [workerConfig],
      validationSchema: envSchema,
    }),
    DatabaseModule.forRootAsync({
      inject: [workerConfig.KEY],
      url: (config: ConfigType<typeof workerConfig>) => config.databaseUrl,
    }),
    BrokerModule.forRootAsync({
      inject: [workerConfig.KEY],
      url: (config: ConfigType<typeof workerConfig>) => config.rabbitmqUrl,
    }),
    // The client connects lazily, on the first operation: the runner's
    // `ensureIndexes` at boot is what makes an unreachable server stop the
    // worker.
    MongoModule.forRootAsync({
      inject: [workerConfig.KEY],
      url: (config: ConfigType<typeof workerConfig>) => config.mongoUrl,
    }),
    // Not checked at boot: the breaker and the limiter fail open, so the
    // worker delivers while Redis is unreachable, only without their
    // protection.
    RedisModule.forRootAsync({
      inject: [workerConfig.KEY],
      url: (config: ConfigType<typeof workerConfig>) => config.redisUrl,
      // While Redis is unreachable, ioredis would hold each command through
      // up to 20 reconnect attempts (about 10 s, then up to 2 s apart) before
      // rejecting it, and every delivery would wait that long, twice, before
      // failing open. Instead a command is rejected at once while the client
      // is not connected, and one already sent when the connection drops is
      // rejected after a single reconnect attempt. The price: a delivery in
      // the moment before the first connection at boot fails open too.
      clientOptions: { enableOfflineQueue: false, maxRetriesPerRequest: 1 },
    }),
  ],
  controllers: [StatusController, MetricsController, ChaosController],
  providers: [
    { provide: ProcessKiller, useClass: SigkillProcessKiller },
    {
      provide: ATTEMPT_LOG,
      inject: [MONGO, workerConfig.KEY],
      useFactory: (
        client: MongoClient,
        config: ConfigType<typeof workerConfig>,
      ) =>
        new MongoAttemptLog(client.db(config.mongoDb).collection('attempts')),
    },
    {
      provide: CIRCUIT_BREAKER,
      inject: [REDIS],
      // The PRD's thresholds and durations, in every environment: they are
      // not scaled with TIME_SCALE.
      useFactory: (redis: Redis) => new CircuitBreaker(redis),
    },
    {
      provide: ENDPOINT_LIMITER,
      inject: [REDIS],
      // The PRD's cap, lease and rate; an endpoint may override its rate.
      useFactory: (redis: Redis) => new EndpointLimiter(redis),
    },
    {
      provide: SECRET_OPENER,
      inject: [workerConfig.KEY],
      // Decrypted secrets stay in this worker's memory for the PRD's 60 s, so
      // a busy endpoint does not unwrap its data key on every delivery.
      useFactory: (config: ConfigType<typeof workerConfig>) =>
        new CachedSecretOpener(
          new SecretCipher(
            new EnvKeyProvider({ kekId: 'v1', key: config.secretsKek }),
          ),
        ),
    },
    { provide: METRICS_REGISTRY, useFactory: createMetricsRegistry },
    {
      provide: DELIVERY_METRICS,
      inject: [METRICS_REGISTRY, DATABASE, BROKER, REDIS, workerConfig.KEY],
      // The system-wide gauges are read at each scrape, here because the
      // worker already holds every connection they need; with several workers
      // each reports the same values, read with max() in PromQL.
      useFactory: (
        registry: MetricsRegistry,
        db: Kysely<Database>,
        broker: BrokerConnection,
        redis: Redis,
        config: ConfigType<typeof workerConfig>,
      ) => {
        const logger = new Logger('Metrics');
        const names = topologyNames(config.brokerNamespace);
        // The queues where depth is work waiting; the retry tiers and park
        // queues hold timed waits.
        const queues = [
          names.dispatchQueue,
          ...Array.from({ length: config.laneCount }, (_, lane) =>
            names.laneQueue(lane),
          ),
          names.retryReadyQueue,
          names.deadLetterQueue,
        ];
        return createDeliveryMetrics({
          registry,
          sources: {
            outboxUnpublished: () => countUnpublished(db),
            queueDepths: () => readQueueDepths(broker, queues),
            openCircuits: () => countOpenCircuits(redis),
          },
          onCollectError: (metric, error) =>
            logger.warn('metric source unavailable', {
              metric,
              error: error instanceof Error ? error.message : String(error),
            }),
        });
      },
    },
    WorkerRunner,
  ],
})
export class WorkerModule {}
