import { registerAs } from '@nestjs/config';
import { loadEnv } from './env.schema.js';

export const gatewayConfig = registerAs('gateway', () => {
  const env = loadEnv();
  return {
    port: env.PORT,
  };
});
