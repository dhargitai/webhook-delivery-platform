import { describe, expect, it } from 'vitest';
import { createApiClient } from '../api/api-client.js';
import { listAttempts } from './attempts-api.js';

/** Answers every call with `body` and records the paths asked for. */
function apiAnswering(body: unknown) {
  const paths: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    // The client always sends a URL string.
    if (typeof input !== 'string') throw new Error('expected a URL string');
    if (init?.method !== 'GET') throw new Error(`unexpected ${init?.method}`);
    paths.push(input.replace('http://api.test', ''));
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  const client = createApiClient({
    fetch,
    apiUrl: 'http://api.test',
    token: 't',
    onUnauthorized: () => {},
  });
  return { client, paths };
}

const ENDPOINT_ID = '0193b5a2-7c1e-7a3b-9f00-000000000001';
const EVENT_ID = '0193b5a2-7c1e-7a3b-9f00-0000000000e1';

const emptyLastPage = { data: [], next_cursor: null, has_more: false };

const failedWire = {
  id: '675f0a000000000000000001',
  endpoint_id: ENDPOINT_ID,
  event_id: EVENT_ID,
  delivery_id: 'd-1',
  attempt_no: 2,
  ts: '2026-12-16T09:00:00.000Z',
  status: 'failure',
  http_status: 503,
  latency_ms: 120,
  response_snippet: 'unavailable',
  error: 'http_error: HTTP 503',
  replay_id: '0193b5a2-7c1e-7a3b-9f00-0000000000a1',
};

/** A timeout: no HTTP status, no snippet, and not a replay. */
const timedOutWire = {
  ...failedWire,
  id: '675f0a000000000000000000',
  attempt_no: 1,
  ts: '2026-12-16T08:59:55.000Z',
  http_status: null,
  latency_ms: 10_000,
  response_snippet: null,
  error: 'timeout',
  replay_id: null,
};

describe('attempts API', () => {
  it('asks for a page with no filter when none is set', async () => {
    const { client, paths } = apiAnswering(emptyLastPage);

    await listAttempts(client, { filters: {}, limit: 100 });

    expect(paths).toEqual(['/v1/attempts?limit=100']);
  });

  it('sends each filter set and the cursor under their API names', async () => {
    const { client, paths } = apiAnswering(emptyLastPage);

    await listAttempts(client, {
      filters: {
        endpointId: ENDPOINT_ID,
        eventId: EVENT_ID,
        status: 'failure',
      },
      cursor: 'eyJ0cyI6MX0',
      limit: 100,
    });

    const query = new URL(`http://api.test${paths[0] ?? ''}`).searchParams;
    expect(Object.fromEntries(query)).toEqual({
      endpoint_id: ENDPOINT_ID,
      event_id: EVENT_ID,
      status: 'failure',
      cursor: 'eyJ0cyI6MX0',
      limit: '100',
    });
  });

  it('leaves out a filter that is undefined', async () => {
    const { client, paths } = apiAnswering(emptyLastPage);

    await listAttempts(client, {
      filters: { endpointId: undefined, status: 'success' },
      limit: 100,
    });

    expect(paths).toEqual(['/v1/attempts?status=success&limit=100']);
  });

  it('maps the page from the wire shape', async () => {
    const { client } = apiAnswering({
      data: [failedWire, timedOutWire],
      next_cursor: 'next-page',
      has_more: true,
    });

    expect(await listAttempts(client, { filters: {}, limit: 100 })).toEqual({
      attempts: [
        {
          id: '675f0a000000000000000001',
          endpointId: ENDPOINT_ID,
          eventId: EVENT_ID,
          deliveryId: 'd-1',
          attemptNo: 2,
          ts: new Date('2026-12-16T09:00:00.000Z'),
          status: 'failure',
          httpStatus: 503,
          latencyMs: 120,
          responseSnippet: 'unavailable',
          error: 'http_error: HTTP 503',
          replayId: '0193b5a2-7c1e-7a3b-9f00-0000000000a1',
        },
        {
          id: '675f0a000000000000000000',
          endpointId: ENDPOINT_ID,
          eventId: EVENT_ID,
          deliveryId: 'd-1',
          attemptNo: 1,
          ts: new Date('2026-12-16T08:59:55.000Z'),
          status: 'failure',
          httpStatus: null,
          latencyMs: 10_000,
          responseSnippet: null,
          error: 'timeout',
          replayId: null,
        },
      ],
      nextCursor: 'next-page',
    });
  });

  it('gives no next cursor on the last page', async () => {
    const { client } = apiAnswering(emptyLastPage);

    const page = await listAttempts(client, { filters: {}, limit: 100 });

    expect(page.nextCursor).toBeNull();
  });
});
