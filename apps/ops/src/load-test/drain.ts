import {
  deliveryKey,
  type EarlyAttempt,
  earliestByDelivery,
} from './early-attempts.js';
import type { PacerClock } from './pacer.js';
import type { ExpectedDelivery } from './report.js';

const DRAIN_POLL_MS = 1_000;

export interface DrainDeps {
  /** One read of the run's first and second attempts. */
  read: () => Promise<EarlyAttempt[]>;
  clock: PacerClock;
}

/**
 * Polls the attempt log until every expected delivery has its first attempt,
 * and every one whose first attempt failed has its retry too, or until the
 * deadline passes. Returns the last read. Without waiting for the retries,
 * the failures of the run's last seconds would be counted as missing retries
 * only because the drain stopped before their delay ran out.
 */
export async function drainAttempts(
  { read, clock }: DrainDeps,
  query: { expected: readonly ExpectedDelivery[]; deadline: number },
): Promise<EarlyAttempt[]> {
  for (;;) {
    const found = await read();
    if (isComplete(query.expected, found) || clock.now() >= query.deadline) {
      return found;
    }
    await clock.sleep(DRAIN_POLL_MS);
  }
}

function isComplete(
  expected: readonly ExpectedDelivery[],
  found: readonly EarlyAttempt[],
): boolean {
  const firstAt = earliestByDelivery(found, 1);
  const retryAt = earliestByDelivery(found, 2);
  return expected.every((delivery) => {
    const k = deliveryKey(delivery.eventId, delivery.endpointId);
    const first = firstAt.get(k);
    if (first === undefined) return false;
    // Judged by the report the same way: the earliest first attempt decides.
    return first.status === 'success' || retryAt.has(k);
  });
}
