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
    redisPrefix: env.DEMO_REDIS_PREFIX,
    ipLimits: {
      guest_sign_ins: env.DEMO_IP_MAX_GUEST_SIGN_INS,
      scene_runs: env.DEMO_IP_MAX_SCENE_RUNS,
    },
    limits: {
      events: env.DEMO_GUEST_MAX_EVENTS,
      endpoints: env.DEMO_GUEST_MAX_ENDPOINTS,
      runs: env.DEMO_GUEST_MAX_RUNS,
    },
    // Scene runs need all four; any one missing leaves them off.
    scenes:
      env.DEMO_RECEIVER_URL !== undefined &&
      env.DEMO_RECEIVER_CONTROL_URL !== undefined &&
      env.DEMO_WORKER_URL !== undefined &&
      env.CHAOS_TOKEN !== undefined
        ? {
            receiverUrl: env.DEMO_RECEIVER_URL,
            receiverControlUrl: env.DEMO_RECEIVER_CONTROL_URL,
            workerUrl: env.DEMO_WORKER_URL,
            chaosToken: env.CHAOS_TOKEN,
          }
        : null,
  };
});
