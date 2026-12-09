import { randomUUID } from 'node:crypto';
import type { AttemptRecord } from '@wdp/core';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './support/test-app.js';

const PROBLEM_JSON = /^application\/problem\+json/;

interface AttemptBody {
  id: string;
  ts: string;
  endpoint_id: string;
  event_id: string;
  status: string;
}

interface PageBody {
  data: AttemptBody[];
  next_cursor: string | null;
  has_more: boolean;
}

describe('attempts (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  const list = (key: string | null, query: Record<string, string> = {}) => {
    const req = request(t.app.getHttpServer()).get('/v1/attempts').query(query);
    return key === null ? req : req.set('Authorization', `Bearer ${key}`);
  };

  const base = Date.UTC(2026, 11, 4, 9, 0, 0);

  /** An attempt as the worker records it, `second` seconds into the run. */
  const attempt = (
    tenantId: string,
    second: number,
    overrides: Partial<AttemptRecord> = {},
  ): AttemptRecord => ({
    tenantId,
    endpointId: randomUUID(),
    eventId: randomUUID(),
    deliveryId: `delivery-${second}`,
    attemptNo: 1,
    ts: new Date(base + second * 1000),
    status: 'success',
    httpStatus: 200,
    latencyMs: 15,
    responseSnippet: 'ok',
    ...overrides,
  });

  /** Follows `next_cursor` to the end, as a client would. */
  async function readAll(
    key: string,
    query: Record<string, string> = {},
  ): Promise<PageBody[]> {
    const pages: PageBody[] = [];
    let cursor: string | null = null;
    do {
      const res = await list(key, cursor ? { ...query, cursor } : query);
      expect(res.status).toBe(200);
      const page = res.body as PageBody;
      pages.push(page);
      cursor = page.next_cursor;
      if (pages.length > 10) throw new Error('paging never ends');
    } while (cursor !== null);
    return pages;
  }

  it('refuses a request without an API key', async () => {
    const res = await list(null);

    expect(res.status).toBe(401);
  });

  it('pages through every attempt, 50 at a time, newest first', async () => {
    const { tenantId, key } = await t.seedTenant();
    for (let second = 0; second < 120; second++) {
      await t.attempts.record(attempt(tenantId, second));
    }

    const pages = await readAll(key);

    expect(pages.map((p) => p.data.length)).toEqual([50, 50, 20]);
    expect(pages.map((p) => p.has_more)).toEqual([true, true, false]);
    expect(pages.at(-1)?.next_cursor).toBeNull();
    const times = pages.flatMap((p) => p.data.map((a) => a.ts));
    expect(times).toEqual(
      Array.from({ length: 120 }, (_, i) =>
        new Date(base + (119 - i) * 1000).toISOString(),
      ),
    );
  });

  it('narrows by endpoint, by status and by event', async () => {
    const { tenantId, key } = await t.seedTenant();
    const endpointId = randomUUID();
    const eventId = randomUUID();
    await t.attempts.record(attempt(tenantId, 1, { endpointId }));
    await t.attempts.record(
      attempt(tenantId, 2, {
        eventId,
        status: 'failure',
        error: 'http_error: HTTP 503',
        httpStatus: 503,
      }),
    );
    await t.attempts.record(attempt(tenantId, 3));

    const byEndpoint = await list(key, { endpoint_id: endpointId });
    const byStatus = await list(key, { status: 'failure' });
    const byEvent = await list(key, { event_id: eventId });

    expect(
      (byEndpoint.body as PageBody).data.map((a) => a.endpoint_id),
    ).toEqual([endpointId]);
    expect((byStatus.body as PageBody).data.map((a) => a.status)).toEqual([
      'failure',
    ]);
    expect((byEvent.body as PageBody).data.map((a) => a.event_id)).toEqual([
      eventId,
    ]);
  });

  it('returns each attempt in the API’s shape: snake_case, null for what it lacks, no tenant', async () => {
    const { tenantId, key } = await t.seedTenant();
    const recorded: AttemptRecord = {
      tenantId,
      endpointId: randomUUID(),
      eventId: randomUUID(),
      deliveryId: 'delivery-shape',
      attemptNo: 3,
      ts: new Date('2026-12-04T09:30:00.250Z'),
      status: 'failure',
      latencyMs: 10_000,
      error: 'timeout: no answer in 10000 ms',
    };
    await t.attempts.record(recorded);

    const res = await list(key);

    expect(res.status).toBe(200);
    const [only] = (res.body as PageBody).data;
    expect(only).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{24}$/),
      endpoint_id: recorded.endpointId,
      event_id: recorded.eventId,
      delivery_id: 'delivery-shape',
      attempt_no: 3,
      ts: '2026-12-04T09:30:00.250Z',
      status: 'failure',
      http_status: null,
      latency_ms: 10_000,
      response_snippet: null,
      error: 'timeout: no answer in 10000 ms',
      replay_id: null,
    });
  });

  it('marks the attempt of a replay with its replay id', async () => {
    const { tenantId, key } = await t.seedTenant();
    const replayId = randomUUID();
    await t.attempts.record(attempt(tenantId, 1, { replayId }));

    const res = await list(key);

    expect((res.body as PageBody).data[0]).toMatchObject({
      attempt_no: 1,
      replay_id: replayId,
    });
  });

  it('answers a malformed cursor with 400', async () => {
    const { key } = await t.seedTenant();

    const res = await list(key, { cursor: 'not-a-cursor' });

    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
    expect(res.body).toMatchObject({ status: 400, code: 'INVALID_CURSOR' });
  });

  it.each([
    ['a limit above 200', { limit: '201' }],
    ['an unknown parameter', { sort: 'asc' }],
  ])('answers %s with 422', async (_name, query) => {
    const { key } = await t.seedTenant();

    const res = await list(key, query);

    expect(res.status).toBe(422);
    expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
  });

  it('never shows another tenant’s attempts, even with that tenant’s cursor', async () => {
    const a = await t.seedTenant();
    const b = await t.seedTenant();
    await t.attempts.record(attempt(b.tenantId, 1));
    await t.attempts.record(attempt(a.tenantId, 2));
    await t.attempts.record(attempt(a.tenantId, 3));
    await t.attempts.record(attempt(b.tenantId, 4));
    const aFirst = await list(a.key, { limit: '1' });
    const aCursor = (aFirst.body as PageBody).next_cursor;
    expect(aCursor).not.toBeNull();

    const res = await list(b.key, { cursor: aCursor ?? '' });

    expect(res.status).toBe(200);
    expect((res.body as PageBody).data.map((x) => x.ts)).toEqual([
      new Date(base + 1000).toISOString(),
    ]);
  });
});
