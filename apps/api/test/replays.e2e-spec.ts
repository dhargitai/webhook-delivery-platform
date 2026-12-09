import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './support/test-app.js';

const PROBLEM_JSON = /^application\/problem\+json/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('POST /v1/events/:event_id/replays (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    // A small bucket that does not refill mid-test, so the rate limit test
    // needs only a few requests; every other test uses a tenant of its own.
    t = await startTestApp({
      INGEST_RATE_PER_SECOND: '0.01',
      INGEST_BURST: '5',
    });
  });

  afterAll(async () => {
    await t.close();
  });

  const replay = (key: string | null, eventId: string, body?: object) => {
    const req = request(t.app.getHttpServer()).post(
      `/v1/events/${eventId}/replays`,
    );
    if (key !== null) req.set('Authorization', `Bearer ${key}`);
    return body === undefined ? req.send() : req.send(body);
  };

  /** An accepted event of the tenant, stored as ingest stores it. */
  async function seedEvent(tenantId: string): Promise<string> {
    const eventId = randomUUID();
    await t.db
      .insertInto('events')
      .values({
        event_id: eventId,
        tenant_id: tenantId,
        idempotency_key: null,
        request_hash: 'hash',
        event_type: 'invoice.paid',
        payload: JSON.stringify({ invoice: 'INV-42' }),
        published_at: new Date(),
      })
      .execute();
    return eventId;
  }

  async function seedEndpoint(tenantId: string): Promise<string> {
    const row = await t.db
      .insertInto('endpoints')
      .values({
        tenant_id: tenantId,
        url: 'https://hooks.acme.test/in',
        signing_secret: 'whsec_test',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  const replaysOf = (eventId: string) =>
    t.db
      .selectFrom('replays')
      .select(['replay_id', 'tenant_id', 'endpoint_id', 'published_at'])
      .where('event_id', '=', eventId)
      .execute();

  it('refuses a request without an API key', async () => {
    const res = await replay(null, randomUUID());

    expect(res.status).toBe(401);
  });

  it('answers 202 with a replay id and stores an unpublished replay of the whole event', async () => {
    const { tenantId, key } = await t.seedTenant();
    const eventId = await seedEvent(tenantId);

    const res = await replay(key, eventId);

    expect(res.status).toBe(202);
    const { replay_id: replayId } = res.body as { replay_id: string };
    expect(replayId).toMatch(UUID);
    expect(await replaysOf(eventId)).toEqual([
      {
        replay_id: replayId,
        tenant_id: tenantId,
        endpoint_id: null,
        published_at: null,
      },
    ]);
  });

  it('stores a replay narrowed to the endpoint it names', async () => {
    const { tenantId, key } = await t.seedTenant();
    const eventId = await seedEvent(tenantId);
    const endpointId = await seedEndpoint(tenantId);

    const res = await replay(key, eventId, { endpoint_id: endpointId });

    expect(res.status).toBe(202);
    expect((await replaysOf(eventId))[0]?.endpoint_id).toBe(endpointId);
  });

  it('gives every replay of the same event its own id', async () => {
    const { tenantId, key } = await t.seedTenant();
    const eventId = await seedEvent(tenantId);

    const first = await replay(key, eventId, {});
    const second = await replay(key, eventId, {});

    expect(first.body).not.toEqual(second.body);
    expect(await replaysOf(eventId)).toHaveLength(2);
  });

  describe('not found', () => {
    it('answers 404 for an event that does not exist', async () => {
      const { key } = await t.seedTenant();

      const res = await replay(key, randomUUID());

      expect(res.status).toBe(404);
      expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
      expect(res.body).toMatchObject({ code: 'EVENT_NOT_FOUND' });
    });

    it("answers 404 for another tenant's event, and stores nothing", async () => {
      const owner = await t.seedTenant();
      const other = await t.seedTenant();
      const eventId = await seedEvent(owner.tenantId);

      const res = await replay(other.key, eventId);

      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ code: 'EVENT_NOT_FOUND' });
      expect(await replaysOf(eventId)).toEqual([]);
    });

    it("answers 404 for another tenant's endpoint, and stores nothing", async () => {
      const { tenantId, key } = await t.seedTenant();
      const eventId = await seedEvent(tenantId);
      const foreign = await seedEndpoint((await t.seedTenant()).tenantId);

      const res = await replay(key, eventId, { endpoint_id: foreign });

      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ code: 'ENDPOINT_NOT_FOUND' });
      expect(await replaysOf(eventId)).toEqual([]);
    });
  });

  describe('validation', () => {
    it('answers 400 for an event id that is not a UUID', async () => {
      const { key } = await t.seedTenant();

      const res = await replay(key, 'not-a-uuid');

      expect(res.status).toBe(400);
      expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
    });

    it.each([
      { name: 'an endpoint id that is not a UUID', body: { endpoint_id: 'x' } },
      { name: 'an unknown field', body: { endpoint: randomUUID() } },
    ])('answers 422 for $name, and stores nothing', async ({ body }) => {
      const { tenantId, key } = await t.seedTenant();
      const eventId = await seedEvent(tenantId);

      const res = await replay(key, eventId, body);

      expect(res.status).toBe(422);
      expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
      expect(await replaysOf(eventId)).toEqual([]);
    });
  });

  it('spends the tenant’s ingest budget: 429 with Retry-After once the burst is spent', async () => {
    const { tenantId, key } = await t.seedTenant();
    const eventId = await seedEvent(tenantId);
    for (let i = 0; i < 5; i++) {
      expect((await replay(key, eventId)).status).toBe(202);
    }

    const limited = await replay(key, eventId);

    expect(limited.status).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(await replaysOf(eventId)).toHaveLength(5);
  });
});
