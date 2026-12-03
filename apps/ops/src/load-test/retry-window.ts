import type { RetryPolicy } from '@wdp/core';

/**
 * The longest a first retry waits by its schedule: tier 1 in its longest
 * jitter bucket. Asked of the worker's own policy (same scale and floor), so
 * it cannot drift from the delays the worker uses.
 */
export function retryWindowMs(policy: RetryPolicy): number {
  // The last bucket is the longest; 0.999 picks it, as any rng in [2/3, 1) does.
  const decision = policy.next(1, () => 0.999);
  if (decision.action !== 'retry') {
    throw new Error('the retry policy gives a failed first attempt no retry');
  }
  return decision.delay;
}
