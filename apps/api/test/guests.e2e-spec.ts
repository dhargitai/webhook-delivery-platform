import { eventually } from '@wdp/messaging/testing';
import { sql } from 'kysely';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './support/test-app.js';

/** The public demo's way in: an invite link makes a guest tenant. */
describe('guest sign-in (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp({
      DEMO_INVITE_CODES: 'alpha-invite, beta-invite',
      DEMO_MAX_GUESTS: '2',
      DEMO_GUEST_PURGE_INTERVAL_MS: '100',
      // These tests sign in many times from one address; the per-IP limit has
      // a spec of its own.
      DEMO_IP_MAX_GUEST_SIGN_INS: '100',
    });
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.db
      .deleteFrom('tenants')
      .where('guest_expires_at', 'is not', null)
      .execute();
  });

  const signIn = (body: object) =>
    request(t.app.getHttpServer()).post('/v1/auth/guests').send(body);

  it('signs a guest in to a tenant of its own, with a token the dashboard routes accept', async () => {
    const seeded = await t.seedTenant();
    await request(t.app.getHttpServer())
      .post('/v1/endpoints')
      .set('Authorization', `Bearer ${seeded.key}`)
      .send({ url: 'https://hooks.acme.test/in' })
      .expect(201);

    const res = await signIn({ invite: 'beta-invite' });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      access_token: expect.any(String),
      token_type: 'Bearer',
      expires_in: 3600,
    });
    const endpoints = await request(t.app.getHttpServer())
      .get('/v1/endpoints')
      .set('Authorization', `Bearer ${res.body.access_token}`);
    expect(endpoints.status).toBe(200);
    // Not the seeded tenant's endpoint: the guest has a tenant of its own.
    expect(endpoints.body).toEqual({ data: [] });
  });

  it('refuses an invite that is not valid, with a problem', async () => {
    const res = await signIn({ invite: 'gamma-invite' });

    expect(res.status).toBe(403);
    expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
    expect(res.body).toMatchObject({
      code: 'INVALID_INVITE',
      detail: 'This invite link is not valid',
    });
  });

  it('refuses a body without an invite', async () => {
    const res = await signIn({});

    expect(res.status).toBe(422);
  });

  it('answers 503 with Retry-After once the demo is full', async () => {
    await signIn({ invite: 'alpha-invite' }).expect(201);
    await signIn({ invite: 'alpha-invite' }).expect(201);

    const res = await signIn({ invite: 'alpha-invite' });

    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ code: 'GUEST_CAPACITY_REACHED' });
    const retryAfter = Number(res.headers['retry-after']);
    expect(retryAfter).toBeGreaterThan(3500);
    expect(retryAfter).toBeLessThanOrEqual(3600);
  });

  it('deletes a guest once it has expired, on its own', async () => {
    const guest = await t.db
      .insertInto('tenants')
      .values({
        name: 'guest-expired',
        guest_expires_at: sql<Date>`now() - interval '1 second'`,
      })
      .returning('id')
      .executeTakeFirstOrThrow();

    await eventually(async () => {
      const left = await t.db
        .selectFrom('tenants')
        .select('id')
        .where('id', '=', guest.id)
        .execute();
      expect(left).toEqual([]);
    });
  });
});
