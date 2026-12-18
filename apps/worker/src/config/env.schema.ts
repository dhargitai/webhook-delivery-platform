import { DEFAULT_ENDPOINT_LIMITER, parseKek } from '@wdp/core';
import { z } from 'zod';

/**
 * Every environment variable the worker reads. A missing variable without a
 * default, or an invalid value, stops it at boot instead of failing on the
 * first delivery.
 */
const envFields = z.object({
  // HTTP port of the status endpoint (the API uses 3000, the mock receiver
  // 4000).
  PORT: z.coerce.number().int().positive().default(3001),
  DATABASE_URL: z.string().min(1),
  RABBITMQ_URL: z.string().min(1),
  // The MongoDB server and database the attempt log is written to.
  MONGO_URL: z.string().min(1),
  MONGO_DB: z.string().min(1).default('wdp'),
  // The Redis server that holds every endpoint's circuit breaker state,
  // shared by all workers.
  REDIS_URL: z.string().min(1),
  // Base64 of the 32-byte key-encryption key that wraps every endpoint
  // secret's data key (AES-256-GCM). No default: a missing or malformed key
  // stops the app at boot. Generate one with `openssl rand -base64 32`.
  SECRETS_KEK_V1: z.string().transform((value, ctx) => {
    try {
      return parseKek(value);
    } catch (error) {
      ctx.addIssue({
        code: 'custom',
        message: error instanceof Error ? error.message : 'invalid KEK',
      });
      return z.NEVER;
    }
  }),
  // Prefix of every exchange and queue. Services of one deployment share it.
  BROKER_NAMESPACE: z.string().min(1).default('wdp'),
  // Number of fresh-delivery lanes the worker consumes: 4 locally, 16 in the
  // design. Must match the dispatcher's.
  LANE_COUNT: z.coerce.number().int().positive().default(4),
  // Jobs handled at once per lane (PRD: fresh-lane prefetch 40). Twice the
  // per-endpoint concurrency cap (20): a hanging endpoint's permitted calls
  // hold their slots for the whole HTTP timeout, so on one worker a prefetch
  // equal to the cap would let them fill the lane, and nothing else on it
  // would move. At 40 they take half. A prefetch at or below the cap is
  // refused, against the limiter's own default, which the worker uses.
  WORKER_PREFETCH: z.coerce
    .number()
    .int()
    .positive()
    .default(40)
    .refine((prefetch) => prefetch > DEFAULT_ENDPOINT_LIMITER.maxConcurrent, {
      message: `must be above the per-endpoint concurrency cap (${DEFAULT_ENDPOINT_LIMITER.maxConcurrent}), or one hanging endpoint can fill its lane`,
    }),
  // Retries handled at once, from the one `retry.ready` queue (PRD: 5, so
  // retries take at most 20% of a worker's concurrency).
  WORKER_RETRY_PREFETCH: z.coerce.number().int().positive().default(5),
  // Divides every retry delay: 1 in production, 30 for a demo, 1000 in tests.
  // Applied when the retry queues are declared, and part of their names.
  TIME_SCALE: z.coerce.number().positive().finite().default(1),
  // No retry delay is shorter than this many ms, however large the scale
  // (PRD: 500 for a demo, 20 in tests).
  RETRY_MIN_DELAY_MS: z.coerce.number().int().min(0).default(0),
  // How long, in real time, one attempt may wait parked on an open circuit
  // (40 s); a circuit that reopens later than the budget left counts as a
  // failed attempt at once. Not scaled by TIME_SCALE, because the breaker's
  // cooldown is not.
  CIRCUIT_DEFERRAL_BUDGET_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(40_000),
  // Comma-separated hosts the SSRF guard lets through, over plain http and
  // any port: the Compose mock receiver in development and on the public
  // demo, empty in any other production. Same format as the API's.
  SSRF_ALLOW_HOSTS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((host) => host.trim().toLowerCase())
        .filter((host) => host !== ''),
    ),
  // Makes SSRF_ALLOW_HOSTS the only hosts an endpoint may target, as on the
  // public demo, where nothing but the internal mock receiver may be called.
  SSRF_ALLOW_HOSTS_ONLY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  // The bearer token of POST /chaos/kills, the demo's worker crash. Unset, the
  // route answers 404: a stack without it has no kill switch at all. Empty, as
  // .env.example leaves it, counts as unset.
  CHAOS_TOKEN: z
    .string()
    .optional()
    .transform((value) => (value === '' ? undefined : value))
    .pipe(z.string().min(32).optional()),
});

/** The variables, plus the rules that hold across several of them. */
export const envSchema = envFields.refine(
  (env) => !env.SSRF_ALLOW_HOSTS_ONLY || env.SSRF_ALLOW_HOSTS.length > 0,
  {
    message:
      'SSRF_ALLOW_HOSTS_ONLY=true needs at least one host in SSRF_ALLOW_HOSTS, or every delivery is refused',
    path: ['SSRF_ALLOW_HOSTS_ONLY'],
  },
);

export type Env = z.output<typeof envSchema>;

/** Parses `process.env`, applying defaults. */
export function loadEnv(): Env {
  return envSchema.parse(process.env);
}
