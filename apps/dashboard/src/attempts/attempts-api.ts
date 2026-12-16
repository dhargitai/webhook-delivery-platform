import { z } from 'zod';
import type { ApiClient } from '../api/api-client.js';

export type AttemptStatus = 'success' | 'failure';

/**
 * One delivery attempt as the dashboard holds it: camelCase, a real `Date`,
 * and `null` for a field the attempt does not have, as the API sends it.
 */
export interface Attempt {
  /** Stable across the fetched log and the live feed, so it deduplicates. */
  id: string;
  endpointId: string;
  eventId: string;
  deliveryId: string;
  attemptNo: number;
  ts: Date;
  status: AttemptStatus;
  httpStatus: number | null;
  latencyMs: number;
  responseSnippet: string | null;
  error: string | null;
  /** The replay the attempt belongs to; null for an original attempt. */
  replayId: string | null;
}

/** What narrows the log; a filter left undefined is not applied. */
export interface AttemptFilters {
  endpointId?: string | undefined;
  eventId?: string | undefined;
  status?: AttemptStatus | undefined;
}

export interface AttemptPage {
  /** Newest first. */
  attempts: Attempt[];
  /** Where the next page starts; null on the last page. */
  nextCursor: string | null;
}

const attemptSchema = z
  .object({
    id: z.string(),
    endpoint_id: z.string(),
    event_id: z.string(),
    delivery_id: z.string(),
    attempt_no: z.number(),
    ts: z.iso.datetime(),
    status: z.enum(['success', 'failure']),
    http_status: z.number().nullable(),
    latency_ms: z.number(),
    response_snippet: z.string().nullable(),
    error: z.string().nullable(),
    replay_id: z.string().nullable(),
  })
  .transform((wire): Attempt => ({
    id: wire.id,
    endpointId: wire.endpoint_id,
    eventId: wire.event_id,
    deliveryId: wire.delivery_id,
    attemptNo: wire.attempt_no,
    ts: new Date(wire.ts),
    status: wire.status,
    httpStatus: wire.http_status,
    latencyMs: wire.latency_ms,
    responseSnippet: wire.response_snippet,
    error: wire.error,
    replayId: wire.replay_id,
  }));

/**
 * A batch of the live feed: the gateway pushes the same items as
 * `GET /v1/attempts`, so they parse the same way.
 */
export const liveBatchSchema = z.array(attemptSchema);

// `has_more` is not kept: the API sends a null `next_cursor` exactly when it
// is false, and the cursor is what the next request needs.
const attemptPageSchema = z
  .object({
    data: z.array(attemptSchema),
    next_cursor: z.string().nullable(),
  })
  .transform((wire): AttemptPage => ({
    attempts: wire.data,
    nextCursor: wire.next_cursor,
  }));

export interface ListAttemptsOptions {
  filters: AttemptFilters;
  /** The previous page's `nextCursor`; absent for the first page. */
  cursor?: string | undefined;
  limit: number;
}

export function listAttempts(
  client: ApiClient,
  { filters, cursor, limit }: ListAttemptsOptions,
): Promise<AttemptPage> {
  const query = new URLSearchParams();
  const set = (name: string, value: string | undefined) => {
    if (value !== undefined) query.set(name, value);
  };
  set('endpoint_id', filters.endpointId);
  set('event_id', filters.eventId);
  set('status', filters.status);
  set('cursor', cursor);
  set('limit', String(limit));
  return client.get(`/attempts?${query.toString()}`, attemptPageSchema);
}
