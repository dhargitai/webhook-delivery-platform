import { registerAs } from '@nestjs/config';
import { loadEnv } from './env.schema.js';

export const gatewayConfig = registerAs('gateway', () => {
  const env = loadEnv();
  return {
    port: env.PORT,
    /** Verifies the dashboard's access tokens. */
    dashboardJwtSecret: env.DASHBOARD_JWT_SECRET,
    rabbitmqUrl: env.RABBITMQ_URL,
    brokerNamespace: env.BROKER_NAMESPACE,
    /** The only origin granted CORS on Socket.IO's long-polling requests. */
    dashboardOrigin: env.DASHBOARD_ORIGIN,
  };
});
