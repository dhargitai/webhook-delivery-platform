import { type ConfigType } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { startService } from '@wdp/common';
import { gatewayConfig } from './config/gateway.config.js';
import { configureGateway } from './configure-gateway.js';
import { GatewayModule } from './gateway.module.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(GatewayModule);
  configureGateway(app);
  // SIGTERM and SIGINT then run the shutdown hooks, so the HTTP server closes
  // within Compose's stop_grace_period.
  app.enableShutdownHooks();
  const { port } = app.get<ConfigType<typeof gatewayConfig>>(gatewayConfig.KEY);
  await app.listen(port);
}
startService(bootstrap);
