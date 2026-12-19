import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { GuestQuota } from '@wdp/core';
import {
  DemoBusyError,
  DemoNotAvailableError,
  DemoRunNotFoundError,
  GuestQuotaExceededError,
} from '@wdp/domain';
import type { DemoRunLock } from './demo-run-lock.js';
import type {
  DemoRun,
  DemoRunOutcome,
  DemoRunStore,
  DemoScene,
} from './demo-run-store.js';
import type { DemoTenants } from './demo-tenants.js';
import type { SceneRunner } from './scene-runner.js';

export interface DemoRunSettings {
  /** Whether this stack has what a scene needs: the receiver, the worker's kill route. */
  enabled: boolean;
  /** The longest a run may hold the site-wide lock. */
  lockTtlMs: number;
  /** Where a guest's runs are counted, and how many it may start. */
  quota: GuestQuota;
  maxRuns: number;
}

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/**
 * Starts a guest's scene and keeps what it says and how it ends, for the
 * dashboard to follow. One run at a time across the whole site: the scenes
 * take a receiver down and kill the worker, which every guest shares.
 */
export class DemoRunsService {
  private readonly logger = new Logger(DemoRunsService.name);
  private readonly inFlight = new Set<Promise<void>>();

  constructor(
    private readonly tenants: DemoTenants,
    private readonly lock: DemoRunLock,
    private readonly store: DemoRunStore,
    private readonly runner: SceneRunner,
    private readonly settings: DemoRunSettings,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Starts the scene and answers at once with the run's id; it plays on in the background. */
  async start(tenantId: string, scene: DemoScene): Promise<string> {
    if (!this.settings.enabled || !(await this.tenants.isLiveGuest(tenantId))) {
      throw new DemoNotAvailableError();
    }
    // Before the lock, so a guest past its quota never holds up the others.
    const { quota, maxRuns } = this.settings;
    if ((await quota.take(tenantId, 'runs', maxRuns)) === 'exceeded') {
      throw new GuestQuotaExceededError('runs', maxRuns);
    }
    const runId = randomUUID();
    const lock = await this.lock.acquire(runId, this.settings.lockTtlMs);
    if (!lock.acquired) {
      throw new DemoBusyError(Math.ceil(lock.retryAfterMs / 1000));
    }

    let key: { id: string; key: string };
    try {
      await this.store.create({
        id: runId,
        tenantId,
        scene,
        startedAt: this.now().toISOString(),
      });
      key = await this.tenants.mintApiKey(tenantId);
    } catch (error) {
      await this.lock.release(runId);
      throw error;
    }

    const running = this.play(runId, scene, key).finally(() =>
      this.inFlight.delete(running),
    );
    this.inFlight.add(running);
    return runId;
  }

  async get(tenantId: string, runId: string): Promise<DemoRun> {
    const run = await this.store.get(runId);
    // Another guest's run reads as missing, so run ids cannot be probed.
    if (run === null || run.tenantId !== tenantId) {
      throw new DemoRunNotFoundError(runId);
    }
    return run;
  }

  /** Resolves once every run started so far has ended. */
  async settled(): Promise<void> {
    await Promise.all(this.inFlight);
  }

  /** Never rejects: whatever happens is stored on the run, and logged. */
  private async play(
    runId: string,
    scene: DemoScene,
    key: { id: string; key: string },
  ): Promise<void> {
    // The scenes narrate synchronously; the lines are written in order, one
    // after the other, and all of them before the outcome.
    let written = Promise.resolve();
    const narrate = (line: string) => {
      const at = this.now().toISOString();
      written = written
        .then(() => this.store.narrate(runId, { at, line }))
        .catch((error: unknown) =>
          this.logger.warn('demo narration not stored', {
            run_id: runId,
            error: errorText(error),
          }),
        );
    };

    let outcome: DemoRunOutcome;
    try {
      const result = await this.runner.run(scene, {
        runId: `demo-${runId.slice(0, 8)}`,
        apiKey: key.key,
        narrate,
      });
      outcome = {
        state: result.pass ? 'passed' : 'failed',
        evidence: result.evidence,
        reasons: result.reasons,
      };
    } catch (error) {
      this.logger.warn('demo scene stopped with an error', {
        run_id: runId,
        scene,
        error: errorText(error),
      });
      outcome = { state: 'error', evidence: [], reasons: [errorText(error)] };
    }

    // The outcome is stored last: once a run reads as ended, its narration is
    // complete, its API key no longer works, and the next run can start.
    await written;
    await this.cleanUp(runId, key.id);
    await this.store.finish(runId, outcome).catch((error: unknown) =>
      this.logger.error('demo run outcome not stored', {
        run_id: runId,
        error: errorText(error),
      }),
    );
  }

  /** Deletes the run's API key and frees the lock; a failure is logged, not thrown. */
  private async cleanUp(runId: string, keyId: string): Promise<void> {
    const results = await Promise.allSettled([
      this.tenants.deleteApiKey(keyId),
      this.lock.release(runId),
    ]);
    for (const result of results) {
      if (result.status === 'rejected') {
        this.logger.error('demo run clean-up failed', {
          run_id: runId,
          error: errorText(result.reason),
        });
      }
    }
  }
}
