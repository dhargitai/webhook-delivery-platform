import { randomUUID } from 'node:crypto';
import { createDatabase, type Database } from '@wdp/core';
import { createTestDatabase, type TestDatabase } from '@wdp/core/testing';
import { type Kysely, sql } from 'kysely';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  inject,
  it,
} from 'vitest';
import type { NewGuest } from './guests.repository.js';
import { KyselyGuestsRepository } from './kysely-guests.repository.js';

describe('KyselyGuestsRepository (real Postgres)', () => {
  let testDb: TestDatabase;
  let db: Kysely<Database>;
  let repo: KyselyGuestsRepository;

  beforeAll(async () => {
    testDb = await createTestDatabase(inject('postgresAdminUrl'));
    // More connections than the concurrent sign-ins below, so they overlap.
    db = createDatabase(testDb.url, { maxConnections: 10 });
    repo = new KyselyGuestsRepository(db);
  });

  afterAll(async () => {
    await db.destroy();
    await testDb.drop();
  });

  beforeEach(async () => {
    await db.deleteFrom('tenants').execute();
  });

  const guest = (overrides: Partial<NewGuest> = {}): NewGuest => {
    const id = randomUUID();
    return {
      name: `guest-${id.slice(0, 8)}`,
      email: `guest-${id}@guests.invalid`,
      passwordHash: 'scrypt$hash',
      ttlSeconds: 3600,
      maxGuests: 3,
      ...overrides,
    };
  };

  /** A guest that expired `secondsAgo` seconds ago, or expires that far ahead when negative. */
  async function existingGuest(expiresInSeconds: number): Promise<void> {
    await db
      .insertInto('tenants')
      .values({
        name: `guest-${randomUUID()}`,
        guest_expires_at: sql<Date>`now() + make_interval(secs => ${expiresInSeconds})`,
      })
      .execute();
  }

  it('creates the guest tenant, expiring after its lifetime, and its user', async () => {
    const asked = guest({ ttlSeconds: 600 });

    const result = await repo.create(asked);

    if (!result.created) throw new Error('expected a guest');
    const tenant = await db
      .selectFrom('tenants')
      .select([
        'name',
        sql<number>`extract(epoch from guest_expires_at - now())`.as('left'),
      ])
      .where('id', '=', result.tenantId)
      .executeTakeFirstOrThrow();
    expect(tenant.name).toBe(asked.name);
    expect(Number(tenant.left)).toBeGreaterThan(595);
    expect(Number(tenant.left)).toBeLessThanOrEqual(600);
    const user = await db
      .selectFrom('users')
      .select(['id', 'tenant_id', 'email', 'password_hash'])
      .where('id', '=', result.userId)
      .executeTakeFirstOrThrow();
    expect(user).toEqual({
      id: result.userId,
      tenant_id: result.tenantId,
      email: asked.email,
      password_hash: 'scrypt$hash',
    });
  });

  it('refuses a guest past the cap, saying when the oldest one expires', async () => {
    await existingGuest(100);
    await existingGuest(2000);
    await existingGuest(3000);

    const result = await repo.create(guest());

    expect(result).toEqual({ created: false, retryAfterSeconds: 100 });
    expect(await db.selectFrom('tenants').select('id').execute()).toHaveLength(
      3,
    );
  });

  it('does not count guests that have expired, or seeded tenants', async () => {
    await existingGuest(-10);
    await existingGuest(-10);
    await existingGuest(-10);
    await db.insertInto('tenants').values({ name: 'seeded' }).execute();
    await existingGuest(1000);

    await expect(repo.create(guest())).resolves.toMatchObject({
      created: true,
    });
  });

  it('never lets concurrent sign-ins take more places than the cap', async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, () => repo.create(guest())),
    );

    expect(results.filter((r) => r.created)).toHaveLength(3);
    expect(
      await db
        .selectFrom('tenants')
        .select('id')
        .where('guest_expires_at', 'is not', null)
        .execute(),
    ).toHaveLength(3);
  });
});
