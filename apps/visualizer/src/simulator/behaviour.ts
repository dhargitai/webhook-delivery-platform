import type { FailureReason } from '../contract/viz-event.js';
import { logNormal, type Random } from './random.js';
import type { SimEndpoint } from './world.js';

export const ENDPOINT_BEHAVIOURS = [
  'healthy',
  'slow',
  'flaky',
  'down',
  'error500',
  'recovering',
] as const;

/** How an endpoint answers calls, which a viewer can change at any moment. */
export type EndpointBehaviour = (typeof ENDPOINT_BEHAVIOURS)[number];

/** What becomes of one call. */
export type CallResult =
  | { ok: true; status: number; latencyMs: number }
  | { ok: false; reason: FailureReason; status?: number; latencyMs: number };

/** The platform gives up on a call after this long, in ms. */
const TIMEOUT_MS = 10_000;

/** Seconds rather than ms, and about 1 call in 50 past the timeout. */
const SLOW_LATENCY = { median: 3_500, spread: 0.5 };

/** No one is listening, so the refusal comes back almost at once, in ms. */
const REFUSED_LATENCY = { median: 5, spread: 0.4 };

/**
 * The share of a flaky endpoint's calls that fail: a nuisance, not an outage.
 * The circuit opens at half, but judges as few as 10 calls, so an unlucky run
 * can open it too: measured, about every 6 minutes at 0.2, but every 40 s at
 * 0.35.
 */
const FLAKY_FAILURE_RATE = 0.2;

/** How long a recovering endpoint takes to go from failing every call to none, in ms. */
const RECOVERY_MS = 20_000;

/**
 * Decides how one call to `endpoint` goes. Latencies are what a viewer sees:
 * only retry waits are compressed, or a slow endpoint would not look slow.
 * `sinceMs` is how long the endpoint has behaved this way.
 */
export function callEndpoint(
  endpoint: SimEndpoint,
  behaviour: EndpointBehaviour,
  sinceMs: number,
  random: Random,
): CallResult {
  const latency = (of: { median: number; spread: number }) =>
    Math.round(logNormal(random, of));
  /** Fails this share of the calls, from 0 to 1. */
  const failSome = (share: number): CallResult => {
    const latencyMs = latency(endpoint.latency);
    return random() < share
      ? { ok: false, reason: 'http_error', status: 503, latencyMs }
      : { ok: true, status: 200, latencyMs };
  };

  switch (behaviour) {
    case 'healthy':
      return { ok: true, status: 200, latencyMs: latency(endpoint.latency) };
    case 'slow': {
      const latencyMs = latency(SLOW_LATENCY);
      return latencyMs < TIMEOUT_MS
        ? { ok: true, status: 200, latencyMs }
        : { ok: false, reason: 'timeout', latencyMs: TIMEOUT_MS };
    }
    case 'flaky':
      return failSome(FLAKY_FAILURE_RATE);
    case 'recovering':
      // A straight line from 1 down to 0. Below 0 no call fails.
      return failSome(1 - sinceMs / RECOVERY_MS);
    case 'down':
      return {
        ok: false,
        reason: 'network_error',
        latencyMs: latency(REFUSED_LATENCY),
      };
    case 'error500':
      return {
        ok: false,
        reason: 'http_error',
        status: 500,
        latencyMs: latency(endpoint.latency),
      };
  }
}
