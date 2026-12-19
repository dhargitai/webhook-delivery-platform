import { registerAs } from '@nestjs/config';
import { loadEnv } from './env.schema.js';

export const ssrfConfig = registerAs('ssrf', () => {
  const env = loadEnv();
  return {
    allowHosts: env.SSRF_ALLOW_HOSTS,
    allowHostsOnly: env.SSRF_ALLOW_HOSTS_ONLY,
  };
});
