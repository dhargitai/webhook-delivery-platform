import type { WithId } from 'mongodb';
import type { StoredAttempt } from './attempt-history.js';
import type { AttemptRecord } from './attempt-log.js';

/**
 * An attempt as MongoDB stores it: the PRD's snake_case fields, with the
 * fields an attempt does not have left out rather than stored as null.
 */
export interface AttemptDocument {
  tenant_id: string;
  endpoint_id: string;
  event_id: string;
  delivery_id: string;
  attempt_no: number;
  ts: Date;
  status: 'success' | 'failure';
  http_status?: number;
  latency_ms: number;
  response_snippet?: string;
  error?: string;
  replay_id?: string;
}

/**
 * Every filter the delivery log offers starts with the tenant and is read
 * newest first, so each index ends in `ts` and `_id` descending: the sort is
 * then served by the index and needs no in-memory SORT stage. The event index
 * takes `ts` too, for the same reason.
 */
export const LOG_INDEXES = [
  {
    name: 'tenant_ts_idx',
    key: { tenant_id: 1, ts: -1, _id: -1 },
  },
  {
    name: 'tenant_endpoint_ts_idx',
    key: { tenant_id: 1, endpoint_id: 1, ts: -1, _id: -1 },
  },
  {
    name: 'tenant_status_ts_idx',
    key: { tenant_id: 1, status: 1, ts: -1, _id: -1 },
  },
  {
    name: 'tenant_event_ts_idx',
    key: { tenant_id: 1, event_id: 1, ts: -1, _id: -1 },
  },
] as const;

export function toDocument(record: AttemptRecord): AttemptDocument {
  return {
    tenant_id: record.tenantId,
    endpoint_id: record.endpointId,
    event_id: record.eventId,
    delivery_id: record.deliveryId,
    attempt_no: record.attemptNo,
    ts: record.ts,
    status: record.status,
    ...(record.httpStatus !== undefined && { http_status: record.httpStatus }),
    latency_ms: record.latencyMs,
    ...(record.responseSnippet !== undefined && {
      response_snippet: record.responseSnippet,
    }),
    ...(record.error !== undefined && { error: record.error }),
    ...(record.replayId !== undefined && { replay_id: record.replayId }),
  };
}

export function fromDocument(doc: WithId<AttemptDocument>): StoredAttempt {
  return {
    id: doc._id.toHexString(),
    tenantId: doc.tenant_id,
    endpointId: doc.endpoint_id,
    eventId: doc.event_id,
    deliveryId: doc.delivery_id,
    attemptNo: doc.attempt_no,
    ts: doc.ts,
    status: doc.status,
    ...(doc.http_status !== undefined && { httpStatus: doc.http_status }),
    latencyMs: doc.latency_ms,
    ...(doc.response_snippet !== undefined && {
      responseSnippet: doc.response_snippet,
    }),
    ...(doc.error !== undefined && { error: doc.error }),
    ...(doc.replay_id !== undefined && { replayId: doc.replay_id }),
  };
}
