import { parseKek, parseOrigin } from '@wdp/core';
import { z } from 'zod';

/** An optional setting, where an empty value, as .env.example leaves it, counts as unset. */
const optionalSetting = (schema: z.ZodType<string, string>) =>
  z
    .string()
    .optional()
    .transform((value) => (value === '' ? undefined : value))
    .pipe(schema.optional());

/**
 * Every environment variable the API reads. A missing variable without a
 * default stops the app at boot instead of failing on the first request.
 */
const envFields = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  // The attempt log the worker writes, which the API reads. The same server
  // and database as the worker's. Connected lazily: the API boots, and takes
  // events, while MongoDB is down; only the attempt routes then fail.
  MONGO_URL: z.string().min(1),
  MONGO_DB: z.string().min(1).default('wdp'),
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
  // The HS256 secret of the dashboard's access tokens: the API issues them at
  // login, and the gateway verifies them with the same value. No default; at
  // least 32 characters, since a short HMAC key can be brute-forced offline.
  // Generate one with `openssl rand -base64 32`.
  DASHBOARD_JWT_SECRET: z.string().min(32),
  // The dashboard's web origin, the only one granted CORS. A bare origin,
  // as the browser sends it (no trailing slash or path). Defaults to the
  // Vite dev server's.
  DASHBOARD_ORIGIN: z
    .string()
    .default('http://localhost:5173')
    .transform((value, ctx) => {
      try {
        return parseOrigin(value);
      } catch (error) {
        ctx.addIssue({
          code: 'custom',
          message: error instanceof Error ? error.message : 'invalid origin',
        });
        return z.NEVER;
      }
    }),
  // Per-tenant ingest limit (PRD: 100 events/s sustained, burst 200).
  INGEST_RATE_PER_SECOND: z.coerce.number().positive().default(100),
  INGEST_BURST: z.coerce.number().int().positive().default(200),
  // Comma-separated hosts exempt from the https and port rules for endpoint
  // URLs: the Compose mock receiver in development and on the public demo,
  // empty in any other production.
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
  // The public demo's guest sign-in. Comma-separated invite codes, one per
  // person or group the demo is shared with; removing one revokes its link.
  // Empty, as on any stack but the public demo, the sign-in answers 404.
  DEMO_INVITE_CODES: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((code) => code.trim())
        .filter((code) => code !== ''),
    ),
  // How many guests may be alive at once, and how long each lives.
  DEMO_MAX_GUESTS: z.coerce.number().int().positive().default(10),
  DEMO_GUEST_TTL_SECONDS: z.coerce.number().int().positive().default(3600),
  // How often the API looks for expired guests to delete.
  DEMO_GUEST_PURGE_INTERVAL_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(60_000),
  // What one guest may do: send events (replays included) and run scenes,
  // in its whole life, and have endpoints, at once. Every scene run registers
  // one endpoint and sends up to 30 events. Past a limit the answer is 429; a
  // fresh guest session from the invite link starts with full ones.
  DEMO_GUEST_MAX_EVENTS: z.coerce.number().int().positive().default(400),
  DEMO_GUEST_MAX_ENDPOINTS: z.coerce.number().int().positive().default(20),
  DEMO_GUEST_MAX_RUNS: z.coerce.number().int().positive().default(10),
  // What one visitor's IP address may do per hour: sign in as a guest, and
  // start scene runs. Past it the answer is 429 with Retry-After.
  DEMO_IP_MAX_GUEST_SIGN_INS: z.coerce.number().int().positive().default(5),
  DEMO_IP_MAX_SCENE_RUNS: z.coerce.number().int().positive().default(20),
  // The namespace of the demo's keys in Redis (the run lock, the runs, the
  // guests' quotas, the per-IP counters), as BROKER_NAMESPACE is the broker's.
  DEMO_REDIS_PREFIX: z.string().min(1).default('demo:'),
  // How many proxies stand in front of the API, each adding the address it
  // was called from to X-Forwarded-For; the visitor's is the one before them.
  // 0 takes the socket's address, as without a proxy, so a visitor cannot
  // name their own. The public demo has two: Cloudflare, then Coolify's.
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
  // What a guest's scene run reaches, all inside the network: the mock
  // receiver as the worker calls it (the base of the scenes' endpoints), the
  // receiver's outage switch and statistics, and the worker's kill route with
  // its token (the worker's CHAOS_TOKEN). Scene runs answer 404 unless all
  // four are set.
  DEMO_RECEIVER_URL: optionalSetting(z.url()),
  DEMO_RECEIVER_CONTROL_URL: optionalSetting(z.url()),
  DEMO_WORKER_URL: optionalSetting(z.url()),
  CHAOS_TOKEN: optionalSetting(z.string().min(32)),
  // The address the dashboard's About page gives as the contact, to signed-in
  // visitors only. Set on the deployment (and in a local .env), never in the
  // repository. Unset, the page shows no contact.
  CONTACT_EMAIL: optionalSetting(z.email()),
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

/** Parses `process.env`, applying defaults. Config namespaces share this one reader. */
export function loadEnv(): Env {
  return envSchema.parse(process.env);
}
