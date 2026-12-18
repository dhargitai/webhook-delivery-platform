import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@wdp/core';
import {
  createTestDatabase,
  sealedEndpointRow,
  type TestDatabase,
  testCipher,
  testKek,
} from '@wdp/core/testing';
import { type Kysely, sql } from 'kysely';
import { type Collection, type Document, MongoClient } from 'mongodb';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { GuestPurger } from './guest-purger.js';
import { KyselyGuestsRepository } from './kysely-guests.repository.js';
import { MongoGuestAttempts } from './mongo-guest-attempts.js';

const cipher = testCipher(testKek());

describe('GuestPurger (real Postgres and MongoDB)', () => {
  const mongoDbName = `wdp_test_${randomUUID().replaceAll('-', '')}`;
  let testDb: TestDatabase;
  let db: Kysely<Database>;
  let mongo: MongoClient;
  let attempts: Collection<Document>;

  beforeAll(async () => {
    testDb = await createTestDatabase(inject('postgresAdminUrl'));
    db = createDatabase(testDb.url);
    mongo = await MongoClient.connect(inject('mongoUrl'));
    attempts = mongo.db(mongoDbName).collection('attempts');
  });

  afterAll(async () => {
    await db.destroy();
    await testDb.drop();
    await mongo.db(mongoDbName).dropDatabase();
    await mongo.close();
  });

  const purger = (batchSize = 20) =>
    new GuestPurger(
      new KyselyGuestsRepository(db),
      new MongoGuestAttempts(attempts),
      batchSize,
    );

  /**
   * A tenant with a user, an endpoint, an event and two logged attempts.
   * `expiresInSeconds` makes it a guest (negative: already expired).
   */
  async function tenantWithData(expiresInSeconds?: number): Promise<string> {
    const tenant = await db
      .insertInto('tenants')
      .values({
        name: `tenant-${randomUUID()}`,
        ...(expiresInSeconds === undefined
          ? {}
          : {
              guest_expires_at: sql<Date>`now() + make_interval(secs => ${expiresInSeconds})`,
            }),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('users')
      .values({
        tenant_id: tenant.id,
        email: `user-${randomUUID()}@acme.test`,
        password_hash: 'scrypt$hash',
      })
      .execute();
    await db
      .insertInto('endpoints')
      .values({
        ...(await sealedEndpointRow(cipher, tenant.id)),
        tenant_id: tenant.id,
        url: 'https://hooks.acme.test/in',
      })
      .execute();
    await db
      .insertInto('events')
      .values({
        event_id: randomUUID(),
        tenant_id: tenant.id,
        event_type: 'invoice.paid',
        payload: JSON.stringify({ invoice: 'INV-42' }),
        request_hash: 'hash',
      })
      .execute();
    await attempts.insertMany([
      { tenant_id: tenant.id, attempt_no: 1, ts: new Date() },
      { tenant_id: tenant.id, attempt_no: 2, ts: new Date() },
    ]);
    return tenant.id;
  }

  async function holdings(tenantId: string) {
    const count = async (
      table: 'tenants' | 'users' | 'endpoints' | 'events',
    ) => {
      const column = table === 'tenants' ? 'id' : 'tenant_id';
      const rows = await db
        .selectFrom(table)
        .select(sql<string>`count(*)`.as('n'))
        .where(column, '=', tenantId)
        .executeTakeFirstOrThrow();
      return Number(rows.n);
    };
    return {
      tenant: await count('tenants'),
      users: await count('users'),
      endpoints: await count('endpoints'),
      events: await count('events'),
      attempts: await attempts.countDocuments({ tenant_id: tenantId }),
    };
  }

  it("deletes an expired guest from both stores, and nobody else's data", async () => {
    const expired = await tenantWithData(-5);
    const live = await tenantWithData(600);
    const seeded = await tenantWithData();

    await expect(purger().runOnce()).resolves.toBe(1);

    expect(await holdings(expired)).toEqual({
      tenant: 0,
      users: 0,
      endpoints: 0,
      events: 0,
      attempts: 0,
    });
    const untouched = {
      tenant: 1,
      users: 1,
      endpoints: 1,
      events: 1,
      attempts: 2,
    };
    expect(await holdings(live)).toEqual(untouched);
    expect(await holdings(seeded)).toEqual(untouched);
  });

  it('takes a batch at a time, the longest expired first', async () => {
    const oldest = await tenantWithData(-300);
    const middle = await tenantWithData(-200);
    const newest = await tenantWithData(-100);

    await expect(purger(2).runOnce()).resolves.toBe(2);

    expect((await holdings(oldest)).tenant).toBe(0);
    expect((await holdings(middle)).tenant).toBe(0);
    expect((await holdings(newest)).tenant).toBe(1);
    await expect(purger(2).runOnce()).resolves.toBe(1);
  });
});
