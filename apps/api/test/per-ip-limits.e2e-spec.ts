import type { SceneResult } from '@wdp/demo';
import { eventually } from '@wdp/messaging/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SceneRunner } from '../src/demo/scene-runner.js';
import { startTestApp, type TestApp } from './support/test-app.js';

class InstantSceneRunner extends SceneRunner {
  run(): Promise<SceneResult> {
    return Promise.resolve({ pass: true, evidence: [], reasons: [] });
  }
}

/** The public demo's limits per visitor's IP, with no proxy trusted. */
describe('per-IP limits (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await startTestApp(
      {
        DEMO_INVITE_CODES: 'invite',
        DEMO_IP_MAX_GUEST_SIGN_INS: '3',
        DEMO_IP_MAX_SCENE_RUNS: '1',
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

  const signIn = (forwardedFor?: string) => {
    const req = request(t.app.getHttpServer()).post('/v1/auth/guests');
    if (forwardedFor !== undefined) req.set('X-Forwarded-For', forwardedFor);
    return req.send({ invite: 'invite' });
  };

  it("refuses an IP's sign-ins past its limit, whatever X-Forwarded-For it sends", async () => {
    const first = await signIn();
    // With no proxy trusted, a made-up header is not taken as the address.
    await signIn('198.51.100.1').expect(201);
    await signIn('198.51.100.2').expect(201);

    const refused = await signIn('198.51.100.3');

    expect(refused.status).toBe(429);
    expect(refused.body).toMatchObject({ code: 'IP_RATE_LIMITED' });
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(3500);

    // And its scene runs past theirs: one run, from a guest it signed in.
    const token = String(first.body.access_token);
    const start = () =>
      request(t.app.getHttpServer())
        .post('/v1/demo/runs')
        .set('Authorization', `Bearer ${token}`)
        .send({ scene: 3 });
    const run = await start().expect(202);
    await eventually(async () => {
      const read = await request(t.app.getHttpServer())
        .get(`/v1/demo/runs/${run.body.run_id}`)
        .set('Authorization', `Bearer ${token}`);
      expect(read.body.state).toBe('passed');
    });
    const second = await start();
    expect(second.status).toBe(429);
    expect(second.body).toMatchObject({ code: 'IP_RATE_LIMITED' });
  });
});
