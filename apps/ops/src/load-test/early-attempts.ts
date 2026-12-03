import type { Collection, Document, Filter } from 'mongodb';

export interface EarlyAttemptsQuery {
  tenantIds: readonly string[];
  /** The run's start: earlier attempts belong to another run. */
  since: Date;
}

/**
 * An `attempt_no` 1 or 2 document of the attempt log: the first attempt gives
 * the time to first attempt, and the second, after a failed first, how long
 * the retry took to come round.
 */
export interface EarlyAttempt {
  eventId: string;
  endpointId: string;
  attemptNo: 1 | 2;
  status: 'success' | 'failure';
  /** When the attempt started. */
  ts: Date;
}

/**
 * Led by `tenant_id` and `ts`, so the attempt log's `{tenant_id, ts, _id}`
 * index serves it; `attempt_no` is checked on the documents that range finds.
 */
export function earlyAttemptsFilter({
  tenantIds,
  since,
}: EarlyAttemptsQuery): Filter<Document> {
  return {
    tenant_id: { $in: [...tenantIds] },
    ts: { $gte: since },
    attempt_no: { $in: [1, 2] },
  };
}

/** Every first and second attempt the run's tenants made since it started. */
export async function readEarlyAttempts(
  attempts: Collection<Document>,
  query: EarlyAttemptsQuery,
): Promise<EarlyAttempt[]> {
  const documents = await attempts
    .find(earlyAttemptsFilter(query), {
      projection: {
        _id: 0,
        event_id: 1,
        endpoint_id: 1,
        attempt_no: 1,
        status: 1,
        ts: 1,
      },
    })
    .toArray();
  return documents.map(toEarlyAttempt);
}

function toEarlyAttempt(document: Document): EarlyAttempt {
  const {
    event_id: eventId,
    endpoint_id: endpointId,
    attempt_no: attemptNo,
    status,
    ts,
  } = document;
  if (typeof eventId !== 'string') {
    throw new Error(`attempt document without a string event_id`);
  }
  if (typeof endpointId !== 'string') {
    throw new Error(`attempt document ${eventId} without a string endpoint_id`);
  }
  if (status !== 'success' && status !== 'failure') {
    throw new Error(
      `attempt document ${eventId} with status ${String(status)}`,
    );
  }
  if (!(ts instanceof Date)) {
    throw new Error(`attempt document ${eventId} without a Date ts`);
  }
  // The filter matches only attempt_no 1 or 2, so anything but 1 is 2.
  return {
    eventId,
    endpointId,
    attemptNo: attemptNo === 1 ? 1 : 2,
    status,
    ts,
  };
}

/** One delivery's key: an event to one endpoint. */
export function deliveryKey(eventId: string, endpointId: string): string {
  return `${eventId}|${endpointId}`;
}

/**
 * The earliest attempt of each delivery with this number, by `deliveryKey`.
 * At-least-once delivery can log the same attempt twice when a worker dies
 * before its ack, and only the earliest copy counts.
 */
export function earliestByDelivery(
  attempts: readonly EarlyAttempt[],
  attemptNo: 1 | 2,
): Map<string, EarlyAttempt> {
  const earliest = new Map<string, EarlyAttempt>();
  for (const attempt of attempts) {
    if (attempt.attemptNo !== attemptNo) continue;
    const k = deliveryKey(attempt.eventId, attempt.endpointId);
    const seen = earliest.get(k);
    if (seen === undefined || attempt.ts < seen.ts) earliest.set(k, attempt);
  }
  return earliest;
}
