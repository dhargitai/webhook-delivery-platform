import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  createTestDatabase,
  type TestDatabase,
  testKek,
} from '@wdp/core/testing';
import { testingNamespace } from '@wdp/messaging/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { ProcessKiller } from '../src/process-killer.js';

const TOKEN = 'a-chaos-token-of-at-least-32-characters';

/** Records the kill instead of ending the test's process. */
class RecordingProcessKiller extends ProcessKiller {
  kills = 0;

  killSelf(): void {
    this.kills += 1;
  }
}

describe('worker chaos route (e2e)', () => {
  let app: INestApplication;
  let testDb: TestDatabase;
  const killer = new RecordingProcessKiller();

  beforeAll(async () => {
    testDb = await createTestDatabase(inject('postgresAdminUrl'));
    // The config module validates the environment while worker.module.ts is
    // evaluated, so the import comes after the environment is set.
    process.env.DATABASE_URL = testDb.url;
    process.env.RABBITMQ_URL = inject('rabbitUrl');
    process.env.BROKER_NAMESPACE = testingNamespace();
    process.env.MONGO_URL = inject('mongoUrl');
    process.env.REDIS_URL = inject('redisUrl');
    process.env.SECRETS_KEK_V1 = testKek();
    process.env.MONGO_DB = `wdp_test_${randomUUID().replaceAll('-', '')}`;
    process.env.CHAOS_TOKEN = TOKEN;
    const { WorkerModule } = await import('../src/worker.module.js');
    const moduleRef = await Test.createTestingModule({
      imports: [WorkerModule],
    })
      .overrideProvider(ProcessKiller)
      .useValue(killer)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await testDb?.drop();
  });

  it('answers POST /chaos/kills with 202, then kills the process, with no /v1 prefix', async () => {
    const response = await request(app.getHttpServer())
      .post('/chaos/kills')
      .set('Authorization', `Bearer ${TOKEN}`);

    expect(response.status).toBe(202);
    expect(killer.kills).toBe(1);
  });

  it('refuses a caller without the token, and kills nothing', async () => {
    const before = killer.kills;

    const response = await request(app.getHttpServer()).post('/chaos/kills');

    expect(response.status).toBe(401);
    expect(killer.kills).toBe(before);
  });
});
