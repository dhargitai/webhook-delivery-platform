import {
  type AttemptOutcome,
  type AttemptRecord,
  uuidV7Millis,
} from '@wdp/core';
import type { AttemptObservation } from '@wdp/observability';

/**
 * What the metrics count of one logged attempt, or `null` for an outcome that
 * is not an attempt (skipped or deferred: no record is written for those).
 *
 * The first-attempt latency is the PRD's SLA measure, the load test's too:
 * from the event's acceptance, the time in its UUIDv7 id, to the start of the
 * delivery's first attempt. A replay's first attempt is a recovery, not a
 * first delivery, so it is left out.
 */
export function attemptObservation(
  record: AttemptRecord,
  outcome: AttemptOutcome,
): AttemptObservation | null {
  if (outcome.kind !== 'delivered' && outcome.kind !== 'failed') return null;
  const acceptedAt =
    record.attemptNo === 1 && record.replayId === undefined
      ? acceptanceTime(record.eventId)
      : undefined;
  return {
    outcome: outcome.kind === 'delivered' ? 'success' : outcome.failure,
    // An attempt failed on an open circuit made no call to time.
    ...(!(outcome.kind === 'failed' && outcome.failure === 'circuit_open') && {
      callLatencyMs: record.latencyMs,
    }),
    ...(acceptedAt !== undefined && {
      firstAttemptLatencyMs: record.ts.getTime() - acceptedAt,
    }),
  };
}

/** Undefined for an id that is not a UUIDv7: a metric never fails a delivery. */
function acceptanceTime(eventId: string): number | undefined {
  try {
    return uuidV7Millis(eventId);
  } catch {
    return undefined;
  }
}
