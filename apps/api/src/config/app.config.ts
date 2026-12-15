import { registerAs } from '@nestjs/config';
import { loadEnv } from './env.schema.js';

export const appConfig = registerAs('app', () => {
  const env = loadEnv();
  return {
    port: env.PORT,
    /** The only origin granted CORS. */
    dashboardOrigin: env.DASHBOARD_ORIGIN,
  };
});
