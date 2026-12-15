import { z } from 'zod';

/** Where the dashboard finds the API and the gateway. */
export interface DashboardConfig {
  /** The public API, without a trailing slash: `${apiUrl}/v1/...`. */
  apiUrl: string;
  /** The gateway's Socket.IO endpoint, without a trailing slash. */
  gatewayUrl: string;
}

const httpUrl = z
  .url({ protocol: /^https?$/ })
  .transform((url) => url.replace(/\/+$/, ''));

// Vite inlines VITE_* variables at build time; the defaults are the ports
// Compose publishes on the host.
const envSchema = z.object({
  VITE_API_URL: httpUrl.default('http://localhost:3000'),
  VITE_GATEWAY_URL: httpUrl.default('http://localhost:3003'),
});

/**
 * Reads the dashboard's settings once at startup, so a bad value fails there,
 * loudly, rather than as a puzzling network error on the first request.
 */
export function loadDashboardConfig(
  env: Partial<Record<keyof z.input<typeof envSchema>, string>>,
): DashboardConfig {
  const parsed = envSchema.parse(env);
  return { apiUrl: parsed.VITE_API_URL, gatewayUrl: parsed.VITE_GATEWAY_URL };
}
