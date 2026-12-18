import { Module } from '@nestjs/common';
import { type ConfigType } from '@nestjs/config';
import {
  type Database,
  IdempotentIngest,
  EventIdGenerator,
  IngestRateLimiter,
  KyselyEventStore,
  KyselyReplayStore,
  ReplayStore,
  UuidV7EventIdGenerator,
} from '@wdp/core';
import { Redis } from 'ioredis';
import { Kysely } from 'kysely';
import { demoConfig } from '../config/demo.config.js';
import { ingestConfig } from '../config/ingest.config.js';
import { DATABASE, REDIS } from '@wdp/common';
import { EventsController } from './events.controller.js';
import { GUEST_EVENT_LIMIT } from './guest-event-quota.guard.js';
import { IngestRateLimitGuard } from './ingest-rate-limit.guard.js';
import { ReplaysController } from './replays.controller.js';
import { ReplaysService } from './replays.service.js';

@Module({
  controllers: [EventsController, ReplaysController],
  providers: [
    {
      // Nest builds the guards named in @UseGuards itself; this is its limit.
      provide: GUEST_EVENT_LIMIT,
      inject: [demoConfig.KEY],
      useFactory: (demo: ConfigType<typeof demoConfig>) => demo.limits.events,
    },
    {
      provide: IdempotentIngest,
      inject: [DATABASE],
      useFactory: (db: Kysely<Database>) =>
        new IdempotentIngest(
          new KyselyEventStore(db),
          new UuidV7EventIdGenerator(),
        ),
    },
    {
      provide: IngestRateLimiter,
      inject: [REDIS, ingestConfig.KEY],
      useFactory: (redis: Redis, config: ConfigType<typeof ingestConfig>) =>
        new IngestRateLimiter(redis, config),
    },
    IngestRateLimitGuard,
    {
      provide: ReplayStore,
      inject: [DATABASE],
      useFactory: (db: Kysely<Database>) => new KyselyReplayStore(db),
    },
    { provide: EventIdGenerator, useClass: UuidV7EventIdGenerator },
    {
      provide: ReplaysService,
      inject: [ReplayStore, EventIdGenerator],
      useFactory: (store: ReplayStore, ids: EventIdGenerator) =>
        new ReplaysService(store, ids),
    },
  ],
})
export class EventsModule {}
