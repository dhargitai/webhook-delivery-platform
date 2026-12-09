import type { StoredAttempt } from '@wdp/core';

/**
 * What the API returns for an attempt: no tenant id, an ISO time, snake_case
 * like the rest of the API, and null for a field the attempt does not have.
 */
export interface AttemptResponse {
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

export function toAttemptResponse(attempt: StoredAttempt): AttemptResponse {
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

/** A page of the delivery log; `next_cursor` is null on the last page. */
export interface AttemptPageResponse {
  data: AttemptResponse[];
  next_cursor: string | null;
  has_more: boolean;
}
