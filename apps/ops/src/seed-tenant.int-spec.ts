import { randomUUID } from 'node:crypto';
import {
  createDatabase,
  type Database,
  parseApiKey,
  verifyApiKey,
  verifyPassword,
} from '@wdp/core';
import { createTestDatabase, type TestDatabase } from '@wdp/core/testing';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { defaultUserEmail, seedTenant } from './seed-tenant.js';

describe('seedTenant (real Postgres)', () => {
  let testDb: TestDatabase;
  let db: Kysely<Database>;

  beforeAll(async () => {
    testDb = await createTestDatabase(inject('postgresAdminUrl'));
    db = createDatabase(testDb.url);
  });

  afterAll(async () => {
    await db.destroy();
    await testDb.drop();
  });

  const name = () => `seed-${randomUUID()}`;

  const keysOf = (tenantId: string) =>
    db
      .selectFrom('api_keys')
      .selectAll()
      .where('tenant_id', '=', tenantId)
      .orderBy('created_at')
      .execute();

  it('creates the tenant and an API key that matches what was stored', async () => {
    const tenantName = name();

    const result = await seedTenant(db, { tenantName });

    expect(result.created).toBe(true);
    const tenant = await db
      .selectFrom('tenants')
      .selectAll()
      .where('id', '=', result.tenantId)
      .executeTakeFirstOrThrow();
    expect(tenant.name).toBe(tenantName);
    const [stored] = await keysOf(result.tenantId);
    expect(stored?.prefix).toBe(parseApiKey(result.apiKey)?.prefix);
    expect(verifyApiKey(result.apiKey, stored?.key_hash ?? '')).toBe(true);
  });

  it('stores only the hash, never the key itself', async () => {
    const result = await seedTenant(db, { tenantName: name() });

    const [stored] = await keysOf(result.tenantId);
    expect(Object.values(stored ?? {}).map(String)).not.toContain(
      result.apiKey,
    );
    expect(JSON.stringify(stored)).not.toContain(result.apiKey);
  });

  it('reuses the tenant when run again with the same name', async () => {
    const tenantName = name();

    const first = await seedTenant(db, { tenantName });
    const second = await seedTenant(db, { tenantName });

    expect(second.tenantId).toBe(first.tenantId);
    expect(second.created).toBe(false);
    const tenants = await db
      .selectFrom('tenants')
      .select('id')
      .where('name', '=', tenantName)
      .execute();
    expect(tenants).toHaveLength(1);
  });

  it('issues a new key each run and leaves earlier keys valid', async () => {
    const tenantName = name();

    const first = await seedTenant(db, { tenantName });
    const second = await seedTenant(db, { tenantName });

    expect(second.apiKey).not.toBe(first.apiKey);
    const stored = await keysOf(first.tenantId);
    expect(stored).toHaveLength(2);
    for (const { apiKey } of [first, second]) {
      expect(stored.some((row) => verifyApiKey(apiKey, row.key_hash))).toBe(
        true,
      );
    }
  });

  it('gives different names different tenants', async () => {
    const a = await seedTenant(db, { tenantName: name() });
    const b = await seedTenant(db, { tenantName: name() });

    expect(a.tenantId).not.toBe(b.tenantId);
  });

  describe('the dashboard user', () => {
    const usersOf = (tenantId: string) =>
      db
        .selectFrom('users')
        .selectAll()
        .where('tenant_id', '=', tenantId)
        .execute();

    const email = () => `ops-${randomUUID()}@acme.test`;

    it('creates a user whose printed password verifies against its stored hash', async () => {
      const result = await seedTenant(db, {
        tenantName: name(),
        email: email(),
      });

      const [user] = await usersOf(result.tenantId);
      expect(user?.email).toBe(result.email);
      await expect(
        verifyPassword(result.password, user?.password_hash ?? ''),
      ).resolves.toBe(true);
    });

    it('names the user after the tenant when no email is given', async () => {
      const tenantName = name();

      const result = await seedTenant(db, { tenantName });

      expect(result.email).toBe(defaultUserEmail(tenantName));
      const [user] = await usersOf(result.tenantId);
      expect(user?.email).toBe(defaultUserEmail(tenantName));
    });

    it('stores the password only as a hash', async () => {
      const result = await seedTenant(db, {
        tenantName: name(),
        email: email(),
      });

      const [user] = await usersOf(result.tenantId);
      expect(JSON.stringify(user)).not.toContain(result.password);
    });

    it('resets the password on a re-run, keeping one user', async () => {
      const tenantName = name();
      const login = email();

      const first = await seedTenant(db, { tenantName, email: login });
      const second = await seedTenant(db, { tenantName, email: login });

      const users = await usersOf(first.tenantId);
      expect(users).toHaveLength(1);
      const hash = users[0]?.password_hash ?? '';
      await expect(verifyPassword(second.password, hash)).resolves.toBe(true);
      await expect(verifyPassword(first.password, hash)).resolves.toBe(false);
    });

    it('treats the email case-insensitively, storing it in lower case', async () => {
      const tenantName = name();
      const id = randomUUID();

      const first = await seedTenant(db, {
        tenantName,
        email: `Ops-${id}@ACME.test`,
      });
      const second = await seedTenant(db, {
        tenantName,
        email: `ops-${id}@acme.test`,
      });

      expect(first.email).toBe(`ops-${id}@acme.test`);
      const users = await usersOf(first.tenantId);
      expect(users).toHaveLength(1);
      await expect(
        verifyPassword(second.password, users[0]?.password_hash ?? ''),
      ).resolves.toBe(true);
    });

    it("refuses another tenant's email and leaves that user alone", async () => {
      const login = email();
      const owner = await seedTenant(db, { tenantName: name(), email: login });

      const intruder = name();
      await expect(
        seedTenant(db, { tenantName: intruder, email: login }),
      ).rejects.toThrow(/another tenant/);

      // Nothing of the refused run is kept, not even its tenant and key.
      const tenants = await db
        .selectFrom('tenants')
        .select('id')
        .where('name', '=', intruder)
        .execute();
      expect(tenants).toHaveLength(0);
      const [user] = await usersOf(owner.tenantId);
      await expect(
        verifyPassword(owner.password, user?.password_hash ?? ''),
      ).resolves.toBe(true);
    });
  });
});
