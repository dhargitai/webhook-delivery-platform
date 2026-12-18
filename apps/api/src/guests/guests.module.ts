import { Module } from '@nestjs/common';
import { type ConfigType } from '@nestjs/config';
import { DashboardTokens } from '@wdp/core';
import { authConfig } from '../config/auth.config.js';
import { demoConfig } from '../config/demo.config.js';
import { GuestsController } from './guests.controller.js';
import { GuestsRepository } from './guests.repository.js';
import { GuestsService } from './guests.service.js';
import { KyselyGuestsRepository } from './kysely-guests.repository.js';

@Module({
  controllers: [GuestsController],
  providers: [
    { provide: GuestsRepository, useClass: KyselyGuestsRepository },
    {
      provide: GuestsService,
      inject: [GuestsRepository, authConfig.KEY, demoConfig.KEY],
      useFactory: (
        guests: GuestsRepository,
        auth: ConfigType<typeof authConfig>,
        demo: ConfigType<typeof demoConfig>,
      ) =>
        new GuestsService(
          guests,
          new DashboardTokens(auth.dashboardJwtSecret),
          demo,
        ),
    },
  ],
})
export class GuestsModule {}
