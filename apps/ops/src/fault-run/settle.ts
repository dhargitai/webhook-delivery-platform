import { MAX_ATTEMPTS } from '@wdp/core';
import { deliveryKey } from '../load-test/early-attempts.js';
import type { FaultAttempt, FaultDelivery } from './fault-report.js';

export interface SettleQuery {
  expected: readonly FaultDelivery[];
  attempts: readonly FaultAttempt[];
  /** Whether the host script has made its last stop. */
  stopsDone: boolean;
}

/**
 * Whether the run can be judged: the host script is done stopping workers,
 * and every expected delivery has its outcome, a success or a failed last
 * attempt (which the worker dead-letters). A kill can still fork a settled
 * delivery's retry, which the drain does not wait for; the report counts
 * whatever repeats it finds.
 */
export function isSettled({
  expected,
  attempts,
  stopsDone,
}: SettleQuery): boolean {
  if (!stopsDone) return false;
  const settled = new Set<string>();
  for (const attempt of attempts) {
    if (attempt.status === 'success' || attempt.attemptNo >= MAX_ATTEMPTS) {
      settled.add(deliveryKey(attempt.eventId, attempt.endpointId));
    }
  }
  return expected.every((d) =>
    settled.has(deliveryKey(d.eventId, d.endpointId)),
  );
}
