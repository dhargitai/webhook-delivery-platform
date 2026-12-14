import type { StoredAttempt } from './attempt-history.js';

/**
 * An attempt as the tenant sees it, in `GET /v1/attempts` and in the live
 * feed alike, so the dashboard can match a live attempt to a fetched one by
 * `id`: no tenant id, an ISO time, snake_case like the rest of the API, and
 * null for a field the attempt does not have.
 */
export interface AttemptView {
  id: string;
  endpoint_id: string;
  event_id: string;
  delivery_id: string;
  attempt_no: number;
  ts: string;
  status: StoredAttempt['status'];
  http_status: number | null;
  latency_ms: number;
  response_snippet: string | null;
  error: string | null;
  /** The replay the attempt belongs to; null for an original attempt. */
  replay_id: string | null;
}

export function toAttemptView(attempt: StoredAttempt): AttemptView {
  return {
    id: attempt.id,
    endpoint_id: attempt.endpointId,
    event_id: attempt.eventId,
    delivery_id: attempt.deliveryId,
    attempt_no: attempt.attemptNo,
    ts: attempt.ts.toISOString(),
    status: attempt.status,
    http_status: attempt.httpStatus ?? null,
    latency_ms: attempt.latencyMs,
    response_snippet: attempt.responseSnippet ?? null,
    error: attempt.error ?? null,
    replay_id: attempt.replayId ?? null,
  };
}
