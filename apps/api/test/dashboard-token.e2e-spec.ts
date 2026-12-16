import { randomUUID } from 'node:crypto';
import { DashboardTokens } from '@wdp/core';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type SeededTenant,
  startTestApp,
  type TestApp,
} from './support/test-app.js';

type Method = 'get' | 'post' | 'put' | 'patch';

/** The dashboard's routes accept its token and scope it to the token's tenant. */
describe('the dashboard token on the API (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  const call = (
    method: Method,
    path: string,
    credential: string | null,
    body?: object,
  ) => {
    const req = request(t.app.getHttpServer())[method](`/v1${path}`);
    if (credential !== null) req.set('Authorization', `Bearer ${credential}`);
    return body === undefined ? req.send() : req.send(body);
  };

  /** Logs the tenant's dashboard user in, as the dashboard does. */
  async function login({ email, password }: SeededTenant): Promise<string> {
    const res = await call('post', '/auth/tokens', null, { email, password });
    expect(res.status).toBe(201);
    return String(res.body.access_token);
  }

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

  it("manages the tenant's endpoints with the token", async () => {
    const tenant = await t.seedTenant();
    const token = await login(tenant);

    const created = await call('post', '/endpoints', token, {
      url: 'https://hooks.acme.test/in',
    });
    expect(created.status).toBe(201);
    const id = String(created.body.id);
    const stored = await t.db
      .selectFrom('endpoints')
      .select('tenant_id')
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    expect(stored.tenant_id).toBe(tenant.tenantId);

    const subscribed = await call(
      'put',
      `/endpoints/${id}/subscriptions`,
      token,
      {
        event_types: ['invoice.paid'],
      },
    );
    expect(subscribed.status).toBe(200);
    const subscriptions = await call(
      'get',
      `/endpoints/${id}/subscriptions`,
      token,
    );
    expect(subscriptions.status).toBe(200);
    expect(JSON.stringify(subscriptions.body)).toContain('invoice.paid');

    const listed = await call('get', '/endpoints', token);
    expect(listed.status).toBe(200);
    expect(JSON.stringify(listed.body)).toContain(id);
    expect((await call('get', `/endpoints/${id}`, token)).status).toBe(200);

    const updated = await call('patch', `/endpoints/${id}`, token, {
      status: 'disabled',
      description: 'paused by the dashboard',
    });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({
      status: 'disabled',
      description: 'paused by the dashboard',
    });

    const circuit = await call('get', `/endpoints/${id}/circuit`, token);
    expect(circuit.status).toBe(200);
    expect(circuit.body).toMatchObject({ state: 'closed' });
  });

  it("lists only the token's tenant's attempts", async () => {
    const mine = await t.seedTenant();
    const other = await t.seedTenant();
    const token = await login(mine);
    const record = (tenantId: string) =>
      t.attempts.record({
        tenantId,
        endpointId: randomUUID(),
        eventId: randomUUID(),
        deliveryId: `delivery-${randomUUID()}`,
        attemptNo: 1,
        ts: new Date(),
        status: 'success',
        httpStatus: 200,
        latencyMs: 12,
        responseSnippet: 'ok',
      });
    await record(mine.tenantId);
    await record(other.tenantId);

    const res = await call('get', '/attempts', token);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });

  it("replays the token's tenant's event", async () => {
    const tenant = await t.seedTenant();
    const eventId = await seedEvent(tenant.tenantId);

    const res = await call(
      'post',
      `/events/${eventId}/replays`,
      await login(tenant),
    );

    expect(res.status).toBe(202);
    const stored = await t.db
      .selectFrom('replays')
      .select('tenant_id')
      .where('replay_id', '=', String(res.body.replay_id))
      .executeTakeFirstOrThrow();
    expect(stored.tenant_id).toBe(tenant.tenantId);
  });

  it("keeps another tenant's endpoint out of the token's reach", async () => {
    const owner = await t.seedTenant();
    const intruder = await t.seedTenant();
    const created = await call('post', '/endpoints', owner.key, {
      url: 'https://hooks.acme.test/in',
    });
    const id = String(created.body.id);
    const token = await login(intruder);

    expect((await call('get', `/endpoints/${id}`, token)).status).toBe(404);
    expect((await call('get', `/endpoints/${id}/circuit`, token)).status).toBe(
      404,
    );
    expect(
      (await call('patch', `/endpoints/${id}`, token, { status: 'disabled' }))
        .status,
    ).toBe(404);
  });

  it('refuses the token on event ingestion, which stays API-key only', async () => {
    const tenant = await t.seedTenant();
    const body = { type: 'invoice.paid', payload: { invoice: 'INV-1' } };

    const withToken = await call('post', '/events', await login(tenant), body);
    const withKey = await call('post', '/events', tenant.key, body);

    expect(withToken.status).toBe(401);
    expect(withKey.status).toBe(202);
  });

  it('refuses a token signed with another secret', async () => {
    const tenant = await t.seedTenant();
    const { token } = await new DashboardTokens(
      'another-secret-that-is-32-chars-long',
    ).issue({ userId: randomUUID(), tenantId: tenant.tenantId });

    expect((await call('get', '/endpoints', token)).status).toBe(401);
  });
});
