import { Module } from '@nestjs/common';
import { ConfigModule, type ConfigType } from '@nestjs/config';
import { DashboardTokens } from '@wdp/core';
import { envSchema } from './config/env.schema.js';
import { gatewayConfig } from './config/gateway.config.js';
import { DashboardGateway } from './dashboard.gateway.js';
import { StatusController } from './status.controller.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [gatewayConfig],
      validationSchema: envSchema,
    }),
  ],
  controllers: [StatusController],
  providers: [
    {
      provide: DashboardTokens,
      inject: [gatewayConfig.KEY],
      useFactory: (config: ConfigType<typeof gatewayConfig>) =>
        new DashboardTokens(config.dashboardJwtSecret),
    },
    DashboardGateway,
  ],
})
export class GatewayModule {}
