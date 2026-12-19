import { registerAs } from '@nestjs/config';
import { loadEnv } from './env.schema.js';

export const appConfig = registerAs('app', () => {
  const env = loadEnv();
  return {
    port: env.PORT,
    /** The only origin granted CORS. */
    dashboardOrigin: env.DASHBOARD_ORIGIN,
    /** Proxies in front of the API whose X-Forwarded-For is believed. */
    trustedProxyHops: env.TRUSTED_PROXY_HOPS,
  };
});
