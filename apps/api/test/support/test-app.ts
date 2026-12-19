import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModuleBuilder } from '@nestjs/testing';
import {
  createDatabase,
  generateApiKey,
  hashPassword,
  MongoAttemptLog,
  type Database,
  type SecretCipher,
} from '@wdp/core';
import {
  createTestDatabase,
  testCipher,
  testDashboardSecret,
  testKek,
  type TestDatabase,
} from '@wdp/core/testing';
import type { Kysely } from 'kysely';
import { MongoClient } from 'mongodb';
import { inject } from 'vitest';

export interface SeededTenant {
  tenantId: string;
  key: string;
  /** The dashboard user's login. */
  email: string;
  password: string;
}

export interface TestApp {
  app: NestExpressApplication;
  /** Direct database access, for seeding and for asserting on stored state. */
  db: Kysely<Database>;
  /** Built from the app's own KEK, to open what it stored. */
  cipher: SecretCipher;
  /**
   * The attempt log the app reads, in a MongoDB database of its own, written
   * as the worker writes it. Its indexes exist, as the worker creates them at
   * boot in production.
   */
  attempts: MongoAttemptLog;
  /** The app's `DASHBOARD_JWT_SECRET`, to check the tokens it issues. */
  dashboardSecret: string;
  /**
   * A fresh tenant with its own API key and dashboard user, so buckets and
   * data never overlap.
   */
  seedTenant(): Promise<SeededTenant>;
  close(): Promise<void>;
}

/**
 * Starts the real app against the shared Postgres, Redis and MongoDB
 * containers, with its own migrated database and its own MongoDB database. `env` overrides environment variables before the
 * app module is loaded.
 */
export async function startTestApp(
  env: Record<string, string> = {},
  /** Swaps providers before the app compiles, as `overrideProvider` does. */
  override: (builder: TestingModuleBuilder) => TestingModuleBuilder = (
    builder,
  ) => builder,
): Promise<TestApp> {
  const testDb: TestDatabase = await createTestDatabase(
    inject('postgresAdminUrl'),
  );
  // The config module validates the environment while app.module.ts is
  // evaluated, so the variables must exist before that import.
  process.env.DATABASE_URL = testDb.url;
  process.env.REDIS_URL = inject('redisUrl');
  process.env.MONGO_URL = inject('mongoUrl');
  const mongoDb = `wdp_test_${randomUUID().replaceAll('-', '')}`;
  process.env.MONGO_DB = mongoDb;
  // The specs share one Redis: each app its own demo keys (lock, quotas, IP
  // counters), so one spec's demo never limits another's.
  process.env.DEMO_REDIS_PREFIX = `t-${randomUUID()}:`;
  // A KEK of its own, unless the spec brings one.
  const kek = env.SECRETS_KEK_V1 ?? testKek();
  process.env.SECRETS_KEK_V1 = kek;
  const dashboardSecret = env.DASHBOARD_JWT_SECRET ?? testDashboardSecret();
  process.env.DASHBOARD_JWT_SECRET = dashboardSecret;
  Object.assign(process.env, env);

  const { AppModule } = await import('../../src/app.module.js');
  const { configureApp } = await import('../../src/configure-app.js');

  const moduleRef = await override(
    Test.createTestingModule({ imports: [AppModule] }),
  ).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  await app.init();

  const db = createDatabase(testDb.url);
  const mongo = await MongoClient.connect(inject('mongoUrl'));
  const attempts = new MongoAttemptLog(
    mongo.db(mongoDb).collection('attempts'),
  );
  await attempts.ensureIndexes();

  return {
    app,
    db,
    cipher: testCipher(kek),
    attempts,
    dashboardSecret,
    async seedTenant() {
      const tenant = await db
        .insertInto('tenants')
        .values({ name: `tenant-${Math.random()}` })
        .returning('id')
        .executeTakeFirstOrThrow();
      const { key, prefix, hash } = generateApiKey();
      await db
        .insertInto('api_keys')
        .values({ tenant_id: tenant.id, prefix, key_hash: hash })
        .execute();
      const email = `user-${randomUUID()}@acme.test`;
      const password = `pw-${randomUUID()}`;
      await db
        .insertInto('users')
        .values({
          tenant_id: tenant.id,
          email,
          // A low scrypt cost keeps the many seeding specs fast; the login
          // reads the cost from the stored hash.
          password_hash: await hashPassword(password, { cost: 1024 }),
        })
        .execute();
      return { tenantId: tenant.id, key, email, password };
    },
    async close() {
      await app.close();
      await db.destroy();
      await testDb.drop();
      await mongo.db(mongoDb).dropDatabase();
      await mongo.close();
    },
  };
}
