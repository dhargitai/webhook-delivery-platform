import type { Collection, Document, Filter } from 'mongodb';
import type { FaultAttempt } from './fault-report.js';

export interface FaultAttemptsQuery {
  tenantIds: readonly string[];
  /** The run's start: earlier attempts belong to another run. */
  since: Date;
}

/**
 * The failure kind `CircuitDeferralBudget` logs for an attempt that waited out
 * its budget on an open circuit: the only failure that made no call.
 */
const NO_CALL_PREFIX = 'circuit_open';

/** Led by `tenant_id` and `ts`, so the `{tenant_id, ts, _id}` index serves it. */
export function faultAttemptsFilter({
  tenantIds,
  since,
}: FaultAttemptsQuery): Filter<Document> {
  return { tenant_id: { $in: [...tenantIds] }, ts: { $gte: since } };
}

/** Every attempt, of every number, the run's tenants made since it started. */
export async function readFaultAttempts(
  attempts: Collection<Document>,
  query: FaultAttemptsQuery,
): Promise<FaultAttempt[]> {
  const documents = await attempts
    .find(faultAttemptsFilter(query), {
      projection: {
        _id: 0,
        event_id: 1,
        endpoint_id: 1,
        attempt_no: 1,
        status: 1,
        ts: 1,
        error: 1,
      },
    })
    .toArray();
  return documents.map(toFaultAttempt);
}

function toFaultAttempt(document: Document): FaultAttempt {
  const {
    event_id: eventId,
    endpoint_id: endpointId,
    attempt_no: attemptNo,
    status,
    ts,
    error,
  } = document;
  if (typeof eventId !== 'string') {
    throw new Error('attempt document without a string event_id');
  }
  if (typeof endpointId !== 'string') {
    throw new Error(`attempt document ${eventId} without a string endpoint_id`);
  }
  if (typeof attemptNo !== 'number' || !Number.isInteger(attemptNo)) {
    throw new Error(
      `attempt document ${eventId} without an integer attempt_no`,
    );
  }
  if (status !== 'success' && status !== 'failure') {
    throw new Error(
      `attempt document ${eventId} with status ${String(status)}`,
    );
  }
  if (!(ts instanceof Date)) {
    throw new Error(`attempt document ${eventId} without a Date ts`);
  }
  const called = !(
    typeof error === 'string' && error.startsWith(`${NO_CALL_PREFIX}:`)
  );
  return { eventId, endpointId, attemptNo, status, ts, called };
}
