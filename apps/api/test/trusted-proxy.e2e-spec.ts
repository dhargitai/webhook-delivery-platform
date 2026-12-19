import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './support/test-app.js';

/**
 * Behind Cloudflare and Coolify's proxy, two proxies stand between the
 * visitor and the API: their visitor address is the one before the last hop.
 */
describe('per-IP limits behind two trusted proxies (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp({
      DEMO_INVITE_CODES: 'invite',
      DEMO_IP_MAX_GUEST_SIGN_INS: '1',
      TRUSTED_PROXY_HOPS: '2',
    });
  });

  afterAll(async () => {
    await t.close();
  });

  // As the request reaches the API: the visitor, as Cloudflare saw it, then
  // Cloudflare's own address, as Coolify's proxy added it.
  const signInAs = (visitor: string) =>
    request(t.app.getHttpServer())
      .post('/v1/auth/guests')
      .set('X-Forwarded-For', `${visitor}, 172.70.0.1`)
      .send({ invite: 'invite' });

  it('counts each forwarded visitor apart', async () => {
    await signInAs('203.0.113.7').expect(201);
    await signInAs('198.51.100.9').expect(201);

    const again = await signInAs('203.0.113.7');

    expect(again.status).toBe(429);
    expect(again.body).toMatchObject({ code: 'IP_RATE_LIMITED' });
  });
});
