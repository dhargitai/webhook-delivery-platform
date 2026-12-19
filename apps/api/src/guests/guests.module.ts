import { Module } from '@nestjs/common';
import { type ConfigType } from '@nestjs/config';
import { MONGO } from '@wdp/common';
import { DashboardTokens, GuestQuota } from '@wdp/core';
import type { MongoClient } from 'mongodb';
import { authConfig } from '../config/auth.config.js';
import { demoConfig } from '../config/demo.config.js';
import { mongoConfig } from '../config/mongo.config.js';
import { GuestAttempts } from './guest-attempts.js';
import { GuestPurgeRunner } from './guest-purge-runner.js';
import { GuestPurger } from './guest-purger.js';
import { GuestsController } from './guests.controller.js';
import { GuestsRepository } from './guests.repository.js';
import { GuestsService } from './guests.service.js';
import { KyselyGuestsRepository } from './kysely-guests.repository.js';
import { MongoGuestAttempts } from './mongo-guest-attempts.js';

@Module({
  controllers: [GuestsController],
  providers: [
    { provide: GuestsRepository, useClass: KyselyGuestsRepository },
    {
      provide: GuestsService,
      inject: [GuestsRepository, GuestQuota, authConfig.KEY, demoConfig.KEY],
      useFactory: (
        guests: GuestsRepository,
        quota: GuestQuota,
        auth: ConfigType<typeof authConfig>,
        demo: ConfigType<typeof demoConfig>,
      ) =>
        new GuestsService(
          guests,
          new DashboardTokens(auth.dashboardJwtSecret),
          quota,
          demo,
        ),
    },
    {
      // The collection the worker writes; the API deletes a guest's from it.
      provide: GuestAttempts,
      inject: [MONGO, mongoConfig.KEY],
      useFactory: (
        client: MongoClient,
        config: ConfigType<typeof mongoConfig>,
      ) => new MongoGuestAttempts(client.db(config.db).collection('attempts')),
    },
    {
      provide: GuestPurger,
      inject: [GuestsRepository, GuestAttempts],
      useFactory: (guests: GuestsRepository, attempts: GuestAttempts) =>
        new GuestPurger(guests, attempts),
    },
    {
      provide: GuestPurgeRunner,
      inject: [GuestPurger, demoConfig.KEY],
      useFactory: (purger: GuestPurger, demo: ConfigType<typeof demoConfig>) =>
        new GuestPurgeRunner(purger, demo.purgeIntervalMs),
    },
  ],
})
export class GuestsModule {}
