import { registerAs } from '@nestjs/config';
import { loadEnv } from './env.schema.js';

export const mongoConfig = registerAs('mongo', () => {
  const env = loadEnv();
  return { url: env.MONGO_URL, db: env.MONGO_DB };
});
