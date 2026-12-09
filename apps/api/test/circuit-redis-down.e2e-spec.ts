import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './support/test-app.js';

/**
 * Its own file, because the app reads its environment once per import: here
 * Redis is a port nothing listens on.
 */
describe('endpoint circuit status while Redis is down (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp({ REDIS_URL: 'redis://127.0.0.1:1' });
  });

  afterAll(async () => {
    await t.close();
  });

  it('answers 503 within the read deadline instead of waiting on reconnects', async () => {
    const { key } = await t.seedTenant();
    // Registering an endpoint needs Postgres only.
    const created = await request(t.app.getHttpServer())
      .post('/v1/endpoints')
      .set('Authorization', `Bearer ${key}`)
      .send({ url: 'https://hooks.acme.test/in' });
    expect(created.status).toBe(201);
    const { id } = created.body as { id: string };

    const startedAt = Date.now();
    const res = await request(t.app.getHttpServer())
      .get(`/v1/endpoints/${id}/circuit`)
      .set('Authorization', `Bearer ${key}`);

    expect(res.status).toBe(503);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({ code: 'CIRCUIT_STATUS_UNAVAILABLE' });
    expect(Date.now() - startedAt).toBeLessThan(4_000);
  });
});
