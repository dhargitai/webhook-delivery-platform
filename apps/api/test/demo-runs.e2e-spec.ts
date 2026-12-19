import type { SceneResult } from '@wdp/demo';
import { eventually } from '@wdp/messaging/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DemoScene } from '../src/demo/demo-run-store.js';
import { type SceneRunContext, SceneRunner } from '../src/demo/scene-runner.js';
import { startTestApp, type TestApp } from './support/test-app.js';

/** A scene that narrates, then waits until the test lets it finish. */
class HeldSceneRunner extends SceneRunner {
  readonly contexts: SceneRunContext[] = [];
  private release: ((result: SceneResult) => void) | undefined;

  run(_scene: DemoScene, context: SceneRunContext): Promise<SceneResult> {
    this.contexts.push(context);
    context.narrate('Sending the same event twice under one key...');
    return new Promise((resolve) => {
      this.release = resolve;
    });
  }

  finish(result: SceneResult) {
    this.release?.(result);
  }
}

describe('demo scene runs (e2e)', () => {
  let t: TestApp;
  const runner = new HeldSceneRunner();

  beforeAll(async () => {
    t = await startTestApp(
      {
        DEMO_INVITE_CODES: 'invite',
        DEMO_RECEIVER_URL: 'http://mock-receiver:4000',
        DEMO_RECEIVER_CONTROL_URL: 'http://mock-receiver:4000',
        DEMO_WORKER_URL: 'http://worker:3001',
        CHAOS_TOKEN: 'a-chaos-token-of-at-least-32-characters',
      },
      (builder) => builder.overrideProvider(SceneRunner).useValue(runner),
    );
  });

  afterAll(async () => {
    runner.finish({ pass: false, evidence: [], reasons: ['test ended'] });
    await t.close();
  });

  const server = () => t.app.getHttpServer();

  async function guestToken(): Promise<string> {
    const res = await request(server())
      .post('/v1/auth/guests')
      .send({ invite: 'invite' })
      .expect(201);
    return String(res.body.access_token);
  }

  const startRun = (token: string, scene: number) =>
    request(server())
      .post('/v1/demo/runs')
      .set('Authorization', `Bearer ${token}`)
      .send({ scene });

  const readRun = (token: string, runId: string) =>
    request(server())
      .get(`/v1/demo/runs/${runId}`)
      .set('Authorization', `Bearer ${token}`);

  it("runs a guest's scene, one at a time across the site, and shows how it went", async () => {
    const guest = await guestToken();
    const other = await guestToken();

    const started = await startRun(guest, 3);

    expect(started.status).toBe(202);
    const runId = String(started.body.run_id);
    const running = await readRun(guest, runId);
    expect(running.status).toBe(200);
    expect(running.body).toMatchObject({
      id: runId,
      scene: 3,
      state: 'running',
      narration: [
        {
          at: expect.any(String),
          line: 'Sending the same event twice under one key...',
        },
      ],
    });

    // The run's own API key works while it runs.
    const [context] = runner.contexts;
    await request(server())
      .get('/v1/endpoints')
      .set('Authorization', `Bearer ${context?.apiKey}`)
      .expect(200);

    // Another visitor waits for it.
    const busy = await startRun(other, 1);
    expect(busy.status).toBe(409);
    expect(busy.body).toMatchObject({ code: 'DEMO_BUSY' });
    expect(Number(busy.headers['retry-after'])).toBeGreaterThan(0);
    // And cannot read it.
    expect((await readRun(other, runId)).status).toBe(404);

    runner.finish({ pass: true, evidence: ['one event_id'], reasons: [] });

    await eventually(async () => {
      const done = await readRun(guest, runId);
      expect(done.body).toMatchObject({
        state: 'passed',
        evidence: ['one event_id'],
        reasons: [],
      });
    });
    // The key went with the run, and the demo is free again.
    await request(server())
      .get('/v1/endpoints')
      .set('Authorization', `Bearer ${context?.apiKey}`)
      .expect(401);
    const next = await startRun(other, 1);
    expect(next.status).toBe(202);
    runner.finish({ pass: true, evidence: [], reasons: [] });
  });

  it('is not there for a seeded tenant', async () => {
    const { key } = await t.seedTenant();

    const res = await startRun(key, 1);

    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ code: 'DEMO_NOT_AVAILABLE' });
  });

  it('refuses a scene that does not exist', async () => {
    const res = await startRun(await guestToken(), 4);

    expect(res.status).toBe(422);
  });
});
