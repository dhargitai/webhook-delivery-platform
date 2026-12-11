import { DashboardTokens } from '@wdp/core';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTestApp, type TestApp } from './support/test-app.js';

const PROBLEM_JSON = /^application\/problem\+json/;

/** The claims of a JWT, read without verifying it. */
function claimsOf(token: string): { iat?: number; exp?: number } {
  const payload = token.split('.')[1] ?? '';
  return JSON.parse(Buffer.from(payload, 'base64url').toString()) as {
    iat?: number;
    exp?: number;
  };
}

describe('POST /v1/auth/tokens (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  const login = (body: unknown) =>
    request(t.app.getHttpServer())
      .post('/v1/auth/tokens')
      .send(body as object);

  it("returns a 1 h bearer token for the user's tenant", async () => {
    const { tenantId, email, password } = await t.seedTenant();

    const res = await login({ email, password });

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      access_token: expect.any(String),
      token_type: 'Bearer',
      expires_in: 3600,
    });
    const token = String(res.body.access_token);
    await expect(
      new DashboardTokens(t.dashboardSecret).verify(token),
    ).resolves.toMatchObject({ tenantId });
    const { iat, exp } = claimsOf(token);
    expect((exp ?? 0) - (iat ?? 0)).toBe(3600);
  });

  it('matches the email case-insensitively', async () => {
    const { email, password } = await t.seedTenant();

    const res = await login({ email: email.toUpperCase(), password });

    expect(res.status).toBe(201);
  });

  it('answers a wrong password and an unknown email with the same 401', async () => {
    const { email, password } = await t.seedTenant();

    const wrongPassword = await login({ email, password: `${password}x` });
    const unknownEmail = await login({ email: `x${email}`, password });

    for (const res of [wrongPassword, unknownEmail]) {
      expect(res.status).toBe(401);
      expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
      expect(res.body).not.toHaveProperty('access_token');
    }
    // One body for both causes, so a caller cannot probe which emails exist.
    expect(unknownEmail.body).toEqual(wrongPassword.body);
  });

  it.each([
    { name: 'a missing password', body: { email: 'a@acme.test' } },
    { name: 'a missing email', body: { password: 'pw' } },
    { name: 'an empty password', body: { email: 'a@acme.test', password: '' } },
    {
      name: 'a numeric password',
      body: { email: 'a@acme.test', password: 42 },
    },
    {
      name: 'an unknown field',
      body: { email: 'a@acme.test', password: 'pw', tenant_id: 'x' },
    },
  ])('rejects $name with 422', async ({ body }) => {
    const res = await login(body);

    expect(res.status).toBe(422);
    expect(res.headers['content-type']).toMatch(PROBLEM_JSON);
  });

  it('keeps every other route behind authentication', async () => {
    const res = await request(t.app.getHttpServer()).get('/v1/endpoints');

    expect(res.status).toBe(401);
  });
});
