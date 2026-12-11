import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { envSchema } from './config/env.schema.js';
import { gatewayConfig } from './config/gateway.config.js';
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
})
export class GatewayModule {}
