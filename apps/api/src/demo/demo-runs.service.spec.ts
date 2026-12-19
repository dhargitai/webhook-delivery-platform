import { FakeGuestQuota } from '@wdp/core/testing';
import type { SceneResult } from '@wdp/demo';
import {
  DemoBusyError,
  DemoNotAvailableError,
  DemoRunNotFoundError,
  GuestQuotaExceededError,
} from '@wdp/domain';
import { describe, expect, it } from 'vitest';
import { DemoRunLock, type LockAttempt } from './demo-run-lock.js';
import {
  type DemoRun,
  type DemoRunOutcome,
  DemoRunStore,
  type DemoScene,
  type NarrationLine,
} from './demo-run-store.js';
import { DemoRunsService } from './demo-runs.service.js';
import { DemoTenants } from './demo-tenants.js';
import { SceneRunner, type SceneRunContext } from './scene-runner.js';

class FakeTenants extends DemoTenants {
  readonly guests = new Set<string>(['guest-1', 'guest-2']);
  readonly keys = new Map<string, string>();
  private next = 0;

  isLiveGuest(tenantId: string): Promise<boolean> {
    return Promise.resolve(this.guests.has(tenantId));
  }

  mintApiKey(tenantId: string): Promise<{ id: string; key: string }> {
    this.next += 1;
    const id = `key-${this.next}`;
    this.keys.set(id, tenantId);
    return Promise.resolve({ id, key: `whk_${id}` });
  }

  deleteApiKey(id: string): Promise<void> {
    this.keys.delete(id);
    return Promise.resolve();
  }
}

class FakeLock extends DemoRunLock {
  holder: string | null = null;
  readonly asked: number[] = [];

  acquire(token: string, ttlMs: number): Promise<LockAttempt> {
    this.asked.push(ttlMs);
    if (this.holder !== null) {
      return Promise.resolve({ acquired: false, retryAfterMs: 61_500 });
    }
    this.holder = token;
    return Promise.resolve({ acquired: true });
  }

  release(token: string): Promise<void> {
    if (this.holder === token) this.holder = null;
    return Promise.resolve();
  }
}

class FakeStore extends DemoRunStore {
  readonly runs = new Map<string, DemoRun>();
  /** Called as an outcome is stored, to see what else is true at that moment. */
  onFinish: () => void = () => {};

  create(run: Pick<DemoRun, 'id' | 'tenantId' | 'scene' | 'startedAt'>) {
    this.runs.set(run.id, {
      ...run,
      state: 'running',
      narration: [],
      evidence: [],
      reasons: [],
    });
    return Promise.resolve();
  }

  narrate(runId: string, line: NarrationLine) {
    this.runs.get(runId)?.narration.push(line);
    return Promise.resolve();
  }

  finish(runId: string, outcome: DemoRunOutcome) {
    this.onFinish();
    const run = this.runs.get(runId);
    if (run) {
      Object.assign(run, {
        state: outcome.state,
        evidence: [...outcome.evidence],
        reasons: [...outcome.reasons],
      });
    }
    return Promise.resolve();
  }

  get(runId: string) {
    return Promise.resolve(this.runs.get(runId) ?? null);
  }
}

/** A scene that narrates, then waits until the test lets it finish. */
class FakeRunner extends SceneRunner {
  readonly seen: { scene: DemoScene; context: SceneRunContext }[] = [];
  private finishWith: ((result: SceneResult) => void) | undefined;
  private failWith: ((error: Error) => void) | undefined;

  run(scene: DemoScene, context: SceneRunContext): Promise<SceneResult> {
    this.seen.push({ scene, context });
    context.narrate('the receiver is down');
    return new Promise((resolve, reject) => {
      this.finishWith = resolve;
      this.failWith = reject;
    });
  }

  finish(result: SceneResult) {
    this.finishWith?.(result);
  }

  fail(error: Error) {
    this.failWith?.(error);
  }
}

function setUp(enabled = true) {
  const tenants = new FakeTenants();
  const lock = new FakeLock();
  const store = new FakeStore();
  const runner = new FakeRunner();
  const quota = new FakeGuestQuota();
  for (const guest of tenants.guests)
    quota.guests.set(guest, { events: 0, runs: 0 });
  const service = new DemoRunsService(
    tenants,
    lock,
    store,
    runner,
    { enabled, lockTtlMs: 600_000, quota, maxRuns: 2 },
    () => new Date('2026-12-18T10:00:00.000Z'),
  );
  return { tenants, lock, store, runner, quota, service };
}

describe('DemoRunsService', () => {
  it("runs a guest's scene under the site-wide lock, with an API key of its tenant", async () => {
    const { tenants, lock, runner, service } = setUp();

    const runId = await service.start('guest-1', 2);

    expect(lock.holder).toBe(runId);
    expect(lock.asked).toEqual([600_000]);
    const [seen] = runner.seen;
    expect(seen?.scene).toBe(2);
    expect(seen?.context.apiKey).toBe('whk_key-1');
    expect(tenants.keys.get('key-1')).toBe('guest-1');
    await expect(service.get('guest-1', runId)).resolves.toMatchObject({
      state: 'running',
      scene: 2,
      narration: [
        { at: '2026-12-18T10:00:00.000Z', line: 'the receiver is down' },
      ],
    });
  });

  it('stores the verdict, then frees the lock and deletes the run’s API key', async () => {
    const { tenants, lock, runner, service } = setUp();
    const runId = await service.start('guest-1', 3);

    runner.finish({ pass: true, evidence: ['one event_id'], reasons: [] });
    await service.settled();

    await expect(service.get('guest-1', runId)).resolves.toMatchObject({
      state: 'passed',
      evidence: ['one event_id'],
      reasons: [],
    });
    expect(lock.holder).toBeNull();
    expect(tenants.keys.size).toBe(0);
  });

  it.each([
    [
      'passes',
      (runner: FakeRunner) =>
        runner.finish({ pass: true, evidence: [], reasons: [] }),
    ],
    ['breaks', (runner: FakeRunner) => runner.fail(new Error('scene broke'))],
  ])(
    'has deleted the run’s key and freed the lock by the time a run that %s shows as ended',
    async (_how, end) => {
      const { tenants, lock, store, runner, service } = setUp();
      const seen: { keys: number; holder: string | null }[] = [];
      store.onFinish = () =>
        seen.push({ keys: tenants.keys.size, holder: lock.holder });
      await service.start('guest-1', 3);

      end(runner);
      await service.settled();

      expect(seen).toEqual([{ keys: 0, holder: null }]);
    },
  );

  it('stores a failed verdict with its reasons', async () => {
    const { runner, service } = setUp();
    const runId = await service.start('guest-1', 3);

    runner.finish({ pass: false, evidence: [], reasons: ['0 deliveries'] });
    await service.settled();

    await expect(service.get('guest-1', runId)).resolves.toMatchObject({
      state: 'failed',
      reasons: ['0 deliveries'],
    });
  });

  it('records a scene that broke as an error, and still frees the lock and the key', async () => {
    const { tenants, lock, runner, service } = setUp();
    const runId = await service.start('guest-1', 1);

    runner.fail(new Error('sending demo.outage answered HTTP 429'));
    await service.settled();

    await expect(service.get('guest-1', runId)).resolves.toMatchObject({
      state: 'error',
      reasons: ['sending demo.outage answered HTTP 429'],
    });
    expect(lock.holder).toBeNull();
    expect(tenants.keys.size).toBe(0);
  });

  it('refuses a second run while one holds the lock, saying when to retry', async () => {
    const { runner, service } = setUp();
    await service.start('guest-1', 1);

    const refusal = service.start('guest-2', 3);

    await expect(refusal).rejects.toBeInstanceOf(DemoBusyError);
    await expect(refusal).rejects.toMatchObject({ retryAfterSeconds: 62 });
    expect(runner.seen).toHaveLength(1);
  });

  it('refuses a guest past its run quota, before taking the lock', async () => {
    const { lock, runner, service } = setUp();
    await service.start('guest-1', 3);
    runner.finish({ pass: true, evidence: [], reasons: [] });
    await service.settled();
    await service.start('guest-1', 3);
    runner.finish({ pass: true, evidence: [], reasons: [] });
    await service.settled();

    const refused = service.start('guest-1', 3);

    await expect(refused).rejects.toBeInstanceOf(GuestQuotaExceededError);
    await expect(refused).rejects.toMatchObject({ kind: 'runs', limit: 2 });
    expect(lock.asked).toHaveLength(2);
    expect(runner.seen).toHaveLength(2);
  });

  it('is not there for a tenant that is not a live guest', async () => {
    const { lock, service } = setUp();

    await expect(service.start('seeded', 1)).rejects.toBeInstanceOf(
      DemoNotAvailableError,
    );
    expect(lock.holder).toBeNull();
  });

  it('is not there at all while the demo is not configured', async () => {
    const { service } = setUp(false);

    await expect(service.start('guest-1', 1)).rejects.toBeInstanceOf(
      DemoNotAvailableError,
    );
  });

  it("does not show one guest another guest's run", async () => {
    const { service } = setUp();
    const runId = await service.start('guest-1', 1);

    await expect(service.get('guest-2', runId)).rejects.toBeInstanceOf(
      DemoRunNotFoundError,
    );
    await expect(service.get('guest-1', 'no-such-run')).rejects.toBeInstanceOf(
      DemoRunNotFoundError,
    );
  });
});
