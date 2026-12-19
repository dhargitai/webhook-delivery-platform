import { Module } from '@nestjs/common';
import { type ConfigType } from '@nestjs/config';
import { REDIS } from '@wdp/common';
import { GuestQuota } from '@wdp/core';
import type { SceneResult } from '@wdp/demo';
import type { Redis } from 'ioredis';
import { appConfig } from '../config/app.config.js';
import { demoConfig } from '../config/demo.config.js';
import { DemoRunLock } from './demo-run-lock.js';
import { DemoRunStore } from './demo-run-store.js';
import { DemoRunsController } from './demo-runs.controller.js';
import { DemoRunsService } from './demo-runs.service.js';
import { DemoTenants } from './demo-tenants.js';
import { HttpSceneRunner } from './http-scene-runner.js';
import { KyselyDemoTenants } from './kysely-demo-tenants.js';
import { RedisDemoRunLock } from './redis-demo-run-lock.js';
import { RedisDemoRunStore } from './redis-demo-run-store.js';
import { SceneRunner } from './scene-runner.js';

/**
 * The longest a run may hold the site-wide lock. Scene 1 waits up to 5 min
 * for the recovery after about 40 s of outage; past this, the lock frees
 * itself even if the API died mid-run.
 */
const LOCK_TTL_MS = 10 * 60_000;

/**
 * Stands in while the demo's addresses are not set. The service, told the
 * demo is off, never calls it; if it ever did, it fails rather than calling
 * addresses nobody configured.
 */
class UnconfiguredSceneRunner extends SceneRunner {
  run(): Promise<SceneResult> {
    return Promise.reject(new Error('demo scene runs are not configured'));
  }
}

@Module({
  controllers: [DemoRunsController],
  providers: [
    { provide: DemoTenants, useClass: KyselyDemoTenants },
    {
      provide: DemoRunLock,
      inject: [REDIS, demoConfig.KEY],
      useFactory: (redis: Redis, demo: ConfigType<typeof demoConfig>) =>
        new RedisDemoRunLock(redis, demo.redisPrefix),
    },
    {
      provide: DemoRunStore,
      inject: [REDIS, demoConfig.KEY],
      useFactory: (redis: Redis, demo: ConfigType<typeof demoConfig>) =>
        new RedisDemoRunStore(redis, demo.ttlSeconds, demo.redisPrefix),
    },
    {
      provide: SceneRunner,
      inject: [demoConfig.KEY, appConfig.KEY],
      useFactory: (
        demo: ConfigType<typeof demoConfig>,
        app: ConfigType<typeof appConfig>,
      ) =>
        demo.scenes === null
          ? new UnconfiguredSceneRunner()
          : new HttpSceneRunner({
              ...demo.scenes,
              // The scenes call this very API, from inside its container.
              apiUrl: `http://localhost:${app.port}`,
            }),
    },
    {
      provide: DemoRunsService,
      inject: [
        DemoTenants,
        DemoRunLock,
        DemoRunStore,
        SceneRunner,
        GuestQuota,
        demoConfig.KEY,
      ],
      useFactory: (
        tenants: DemoTenants,
        lock: DemoRunLock,
        store: DemoRunStore,
        runner: SceneRunner,
        quota: GuestQuota,
        demo: ConfigType<typeof demoConfig>,
      ) =>
        new DemoRunsService(tenants, lock, store, runner, {
          enabled: demo.scenes !== null,
          lockTtlMs: LOCK_TTL_MS,
          quota,
          maxRuns: demo.limits.runs,
        }),
    },
  ],
})
export class DemoModule {}
