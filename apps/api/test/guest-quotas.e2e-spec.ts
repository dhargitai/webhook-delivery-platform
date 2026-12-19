import { generateApiKey } from '@wdp/core';
import type { SceneResult } from '@wdp/demo';
import { eventually } from '@wdp/messaging/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SceneRunner } from '../src/demo/scene-runner.js';
import { startTestApp, type TestApp } from './support/test-app.js';

/** A scene that passes at once. */
class InstantSceneRunner extends SceneRunner {
  run(): Promise<SceneResult> {
    return Promise.resolve({ pass: true, evidence: [], reasons: [] });
  }
}

/** A public demo guest's quotas, with small limits. */
describe('guest quotas (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp(
      {
        DEMO_INVITE_CODES: 'invite',
        DEMO_GUEST_MAX_EVENTS: '2',
        DEMO_GUEST_MAX_ENDPOINTS: '1',
        DEMO_GUEST_MAX_RUNS: '1',
        DEMO_RECEIVER_URL: 'http://mock-receiver:4000',
        DEMO_RECEIVER_CONTROL_URL: 'http://mock-receiver:4000',
        DEMO_WORKER_URL: 'http://worker:3001',
        CHAOS_TOKEN: 'a-chaos-token-of-at-least-32-characters',
      },
      (builder) =>
        builder
          .overrideProvider(SceneRunner)
          .useValue(new InstantSceneRunner()),
    );
  });

  afterAll(async () => {
    await t.close();
  });

  const server = () => t.app.getHttpServer();

  /** A guest's token, and an API key of its tenant, as a scene run gets one. */
  async function guest(): Promise<{ token: string; key: string }> {
    const res = await request(server())
      .post('/v1/auth/guests')
      .send({ invite: 'invite' })
      .expect(201);
    const token = String(res.body.access_token);
    const claims = JSON.parse(
      Buffer.from(token.split('.')[1] ?? '', 'base64url').toString(),
    ) as { tenant_id: string };
    const { key, prefix, hash } = generateApiKey();
    await t.db
      .insertInto('api_keys')
      .values({ tenant_id: claims.tenant_id, prefix, key_hash: hash })
      .execute();
    return { token, key };
  }

  const sendEvent = (key: string) =>
    request(server())
      .post('/v1/events')
      .set('Authorization', `Bearer ${key}`)
      .send({ type: 'invoice.paid', payload: {} });

  const register = (credential: string) =>
    request(server())
      .post('/v1/endpoints')
      .set('Authorization', `Bearer ${credential}`)
      .send({ url: 'https://hooks.acme.test/in' });

  const expectQuotaRefusal = (res: request.Response) => {
    expect(res.status).toBe(429);
    expect(res.body).toMatchObject({ code: 'GUEST_QUOTA_EXCEEDED' });
    expect(res.headers['retry-after']).toBeUndefined();
  };

  it("refuses a guest's events past its quota, replays included", async () => {
    const { key } = await guest();
    const first = await sendEvent(key).expect(202);
    await sendEvent(key).expect(202);

    expectQuotaRefusal(await sendEvent(key));
    expectQuotaRefusal(
      await request(server())
        .post(`/v1/events/${first.body.event_id}/replays`)
        .set('Authorization', `Bearer ${key}`)
        .send({}),
    );
  });

  it("refuses a guest's endpoints past its quota", async () => {
    const { token } = await guest();
    await register(token).expect(201);

    expectQuotaRefusal(await register(token));
  });

  it("refuses a guest's scene runs past its quota", async () => {
    const { token } = await guest();
    const start = () =>
      request(server())
        .post('/v1/demo/runs')
        .set('Authorization', `Bearer ${token}`)
        .send({ scene: 3 });
    const first = await start().expect(202);
    await eventually(async () => {
      const run = await request(server())
        .get(`/v1/demo/runs/${first.body.run_id}`)
        .set('Authorization', `Bearer ${token}`);
      expect(run.body.state).toBe('passed');
    });

    expectQuotaRefusal(await start());
  });

  it('leaves a seeded tenant without these limits', async () => {
    const { key } = await t.seedTenant();

    for (let i = 0; i < 3; i++) await sendEvent(key).expect(202);
    await register(key).expect(201);
    await register(key).expect(201);
  });
});
