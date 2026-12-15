import { parseOrigin } from '@wdp/core';
import { z } from 'zod';

/**
 * Every environment variable the gateway reads. An invalid value stops it at
 * boot.
 */
export const envSchema = z.object({
  // HTTP port of the gateway (the API uses 3000, the worker 3001 with the
  // host range 3001-3002 for a second replica, the mock receiver 4000).
  PORT: z.coerce.number().int().positive().default(3003),
  // Verifies the dashboard's access tokens in the Socket.IO handshake: the
  // same value the API signs them with. No default; at least 32 characters.
  DASHBOARD_JWT_SECRET: z.string().min(32),
  // The dashboard's web origin, the only one granted CORS on Socket.IO's
  // long-polling requests. A bare origin, as the browser sends it (no
  // trailing slash or path). Defaults to the Vite dev server's.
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
  // The broker the workers publish logged attempts to, for the live feed.
  RABBITMQ_URL: z.string().min(1),
  // Prefix of every exchange and queue name: the workers' own, or the gateway
  // binds to an exchange nobody publishes to.
  BROKER_NAMESPACE: z.string().min(1).default('wdp'),
});

export type Env = z.output<typeof envSchema>;

/** Parses `process.env`, applying defaults. */
export function loadEnv(): Env {
  return envSchema.parse(process.env);
}
