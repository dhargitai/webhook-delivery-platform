import type { INestApplication } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { gatewayConfig } from './config/gateway.config.js';
import { DashboardIoAdapter } from './dashboard-io.adapter.js';

/**
 * Global setup shared by main.ts and the e2e specs, so tests run the gateway
 * exactly as production does. Call it before `init()` or `listen()`: the
 * Socket.IO server is created then, with the adapter in place.
 */
export function configureGateway(app: INestApplication): void {
  const { dashboardOrigin } = app.get<ConfigType<typeof gatewayConfig>>(
    gatewayConfig.KEY,
  );
  app.useWebSocketAdapter(new DashboardIoAdapter(app, dashboardOrigin));
}
