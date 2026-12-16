import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './support/test-app.js';

/**
 * The browser enforces CORS; the server only answers with the headers that
 * let it through. So these check the headers: present for the dashboard's
 * origin, absent for any other.
 */
describe('CORS for the dashboard (e2e)', () => {
  // Not the default, so the setting is shown to be read.
  const dashboard = 'https://dashboard.test';
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp({ DASHBOARD_ORIGIN: dashboard });
  });

  afterAll(async () => {
    await t.close();
  });

  const preflight = (origin: string, method: string, headers: string) =>
    request(t.app.getHttpServer())
      .options('/v1/endpoints')
      .set('Origin', origin)
      .set('Access-Control-Request-Method', method)
      .set('Access-Control-Request-Headers', headers);

  it("lets the dashboard's origin send an authenticated request", async () => {
    const res = await preflight(
      dashboard,
      'POST',
      'authorization,content-type',
    );

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(dashboard);
    const allowed = String(res.headers['access-control-allow-headers'])
      .toLowerCase()
      .split(',');
    expect(allowed).toEqual(
      expect.arrayContaining(['authorization', 'content-type']),
    );
  });

  it('allows the methods the dashboard uses', async () => {
    const res = await preflight(dashboard, 'PATCH', 'authorization');

    const methods = String(res.headers['access-control-allow-methods']).split(
      ',',
    );
    // PATCH changes an endpoint's description or status (Task 40).
    expect(methods).toEqual(
      expect.arrayContaining(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
    );
  });

  it('allows the Idempotency-Key header', async () => {
    const res = await preflight(dashboard, 'POST', 'idempotency-key');

    expect(
      String(res.headers['access-control-allow-headers']).toLowerCase(),
    ).toContain('idempotency-key');
  });

  it('gives another origin no CORS headers', async () => {
    const res = await preflight(
      'https://evil.test',
      'POST',
      'authorization,content-type',
    );

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('lets the dashboard read Retry-After, which a 429 carries', async () => {
    const res = await request(t.app.getHttpServer())
      .get('/v1/endpoints')
      .set('Origin', dashboard);

    expect(res.headers['access-control-allow-origin']).toBe(dashboard);
    expect(
      String(res.headers['access-control-expose-headers']).toLowerCase(),
    ).toContain('retry-after');
  });
});
