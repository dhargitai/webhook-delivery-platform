import { Module } from '@nestjs/common';
import { ConfigModule, type ConfigType } from '@nestjs/config';
import { BrokerModule } from '@wdp/common';
import { DashboardTokens } from '@wdp/core';
import { AttemptFeed } from './attempt-feed.js';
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
    BrokerModule.forRootAsync({
      inject: [gatewayConfig.KEY],
      url: (config: ConfigType<typeof gatewayConfig>) => config.rabbitmqUrl,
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
    AttemptFeed,
    DashboardGateway,
  ],
})
export class GatewayModule {}
