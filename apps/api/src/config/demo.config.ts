import { registerAs } from '@nestjs/config';
import { loadEnv } from './env.schema.js';

/** The public demo's guest sign-in. */
export const demoConfig = registerAs('demo', () => {
  const env = loadEnv();
  return {
    inviteCodes: env.DEMO_INVITE_CODES,
    maxGuests: env.DEMO_MAX_GUESTS,
    ttlSeconds: env.DEMO_GUEST_TTL_SECONDS,
    purgeIntervalMs: env.DEMO_GUEST_PURGE_INTERVAL_MS,
  };
});
