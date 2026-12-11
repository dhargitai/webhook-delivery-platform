import { randomUUID } from 'node:crypto';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  createTestDatabase,
  type TestDatabase,
} from '../testing/test-database.js';
import { MIGRATIONS_DIR, migrate } from './migrate.js';

describe('database schema (real Postgres)', () => {
  let testDb: TestDatabase;
  let pool: pg.Pool;

  beforeAll(async () => {
    testDb = await createTestDatabase(inject('postgresAdminUrl'));
    pool = new pg.Pool({ connectionString: testDb.url });
  });

  afterAll(async () => {
    await pool.end();
    await testDb.drop();
  });

  async function insertTenant(): Promise<string> {
    const { rows } = await pool.query<{ id: string }>(
      'INSERT INTO tenants (name) VALUES ($1) RETURNING id',
      [`tenant-${randomUUID()}`],
    );
    return rows[0]?.id ?? '';
  }

  async function insertEndpoint(tenantId: string): Promise<string> {
    const { rows } = await pool.query<{ id: string }>(
      'INSERT INTO endpoints (tenant_id, url, signing_secret) VALUES ($1, $2, $3) RETURNING id',
      [tenantId, 'https://hooks.acme.test/in', 'whsec_test'],
    );
    return rows[0]?.id ?? '';
  }

  const insertEvent = (tenantId: string, key: string | null) =>
    pool.query(
      `INSERT INTO events (event_id, tenant_id, idempotency_key, request_hash, event_type, payload)
       VALUES ($1, $2, $3, 'hash', 'invoice.paid', '{}')`,
      [randomUUID(), tenantId, key],
    );

  it('can be migrated again without error', async () => {
    await expect(migrate(testDb.url)).resolves.not.toThrow();
  });

  describe('events', () => {
    it('rejects a second event with the same tenant and idempotency key', async () => {
      const tenantId = await insertTenant();
      await insertEvent(tenantId, 'k');

      await expect(insertEvent(tenantId, 'k')).rejects.toMatchObject({
        code: '23505', // unique_violation
      });
    });

    it('allows many events without an idempotency key', async () => {
      const tenantId = await insertTenant();

      await insertEvent(tenantId, null);

      await expect(insertEvent(tenantId, null)).resolves.toBeDefined();
    });

    it.each([
      { name: 'empty', key: '' },
      { name: 'longer than 255 characters', key: 'k'.repeat(256) },
    ])('rejects an idempotency key that is $name', async ({ key }) => {
      const tenantId = await insertTenant();

      await expect(insertEvent(tenantId, key)).rejects.toMatchObject({
        code: '23514', // check_violation
      });
    });

    it('rejects an event for a tenant that does not exist', async () => {
      await expect(insertEvent(randomUUID(), null)).rejects.toMatchObject({
        code: '23503', // foreign_key_violation
      });
    });

    it('has a partial index covering only unpublished events', async () => {
      const { rows } = await pool.query<{ indexdef: string }>(
        `SELECT indexdef FROM pg_indexes WHERE tablename = 'events' AND indexname = 'events_unpublished_idx'`,
      );

      expect(rows).toHaveLength(1);
      expect(rows[0]?.indexdef).toContain('WHERE (published_at IS NULL)');
    });

    it('has a partial index on the creation time of published events', async () => {
      const { rows } = await pool.query<{ indexdef: string }>(
        `SELECT indexdef FROM pg_indexes WHERE tablename = 'events' AND indexname = 'events_published_created_idx'`,
      );

      expect(rows).toHaveLength(1);
      expect(rows[0]?.indexdef).toContain('(created_at)');
      expect(rows[0]?.indexdef).toContain('WHERE (published_at IS NOT NULL)');
    });
  });

  describe('endpoints', () => {
    it('rejects an endpoint without a signing secret', async () => {
      const tenantId = await insertTenant();

      await expect(
        pool.query('INSERT INTO endpoints (tenant_id, url) VALUES ($1, $2)', [
          tenantId,
          'https://hooks.acme.test/in',
        ]),
      ).rejects.toMatchObject({ code: '23514' }); // check_violation
    });

    describe('sealed signing secret', () => {
      /** A well-formed sealed secret's columns; the bytes need not decrypt. */
      const sealed = () => ({
        secret_kek_id: 'v1',
        secret_wrapped_dek: Buffer.alloc(60, 1),
        secret_iv: Buffer.alloc(12, 2),
        secret_ciphertext: Buffer.alloc(50, 3),
        secret_tag: Buffer.alloc(16, 4),
      });

      async function insertWith(
        columns: Record<string, string | Buffer | null>,
      ) {
        const tenantId = await insertTenant();
        const names = Object.keys(columns);
        return pool.query(
          `INSERT INTO endpoints (tenant_id, url, ${names.join(', ')})
           VALUES ($1, $2, ${names.map((_, i) => `$${i + 3}`).join(', ')})`,
          [tenantId, 'https://hooks.acme.test/in', ...Object.values(columns)],
        );
      }

      it('accepts a sealed secret without a plaintext one', async () => {
        await expect(insertWith(sealed())).resolves.toMatchObject({
          rowCount: 1,
        });
      });

      it('rejects a row holding both the plaintext and the sealed secret', async () => {
        await expect(
          insertWith({ ...sealed(), signing_secret: 'whsec_test' }),
        ).rejects.toMatchObject({ code: '23514' });
      });

      it.each([
        'secret_kek_id',
        'secret_wrapped_dek',
        'secret_iv',
        'secret_ciphertext',
        'secret_tag',
      ])('rejects a sealed secret missing %s', async (column) => {
        await expect(
          insertWith({ ...sealed(), [column]: null }),
        ).rejects.toMatchObject({ code: '23514' });
      });

      it('rejects a partial sealed secret next to a plaintext one', async () => {
        await expect(
          insertWith({
            signing_secret: 'whsec_test',
            secret_kek_id: 'v1',
            secret_iv: Buffer.alloc(12),
          }),
        ).rejects.toMatchObject({ code: '23514' });
      });

      it.each([
        { name: 'an 11-byte IV', change: { secret_iv: Buffer.alloc(11) } },
        { name: 'a 4-byte tag', change: { secret_tag: Buffer.alloc(4) } },
        {
          name: 'a 59-byte wrapped DEK',
          change: { secret_wrapped_dek: Buffer.alloc(59) },
        },
        { name: 'an empty KEK id', change: { secret_kek_id: '' } },
      ])('rejects a sealed secret with $name', async ({ change }) => {
        await expect(
          insertWith({ ...sealed(), ...change }),
        ).rejects.toMatchObject({ code: '23514' });
      });

      describe('previous signing secret', () => {
        /** A well-formed previous secret and the end of its overlap. */
        const previous = () => ({
          previous_secret_kek_id: 'v1',
          previous_secret_wrapped_dek: Buffer.alloc(60, 5),
          previous_secret_iv: Buffer.alloc(12, 6),
          previous_secret_ciphertext: Buffer.alloc(50, 7),
          previous_secret_tag: Buffer.alloc(16, 8),
          previous_secret_expires_at: new Date(Date.now() + 86_400_000),
        });

        async function insertWithPrevious(
          columns: Record<string, string | Buffer | Date | null>,
        ) {
          const tenantId = await insertTenant();
          const all = { ...sealed(), ...columns };
          const names = Object.keys(all);
          return pool.query(
            `INSERT INTO endpoints (tenant_id, url, ${names.join(', ')})
             VALUES ($1, $2, ${names.map((_, i) => `$${i + 3}`).join(', ')})`,
            [tenantId, 'https://hooks.acme.test/in', ...Object.values(all)],
          );
        }

        it('accepts a whole previous secret with its expiry', async () => {
          await expect(insertWithPrevious(previous())).resolves.toMatchObject({
            rowCount: 1,
          });
        });

        it.each([
          'previous_secret_kek_id',
          'previous_secret_wrapped_dek',
          'previous_secret_iv',
          'previous_secret_ciphertext',
          'previous_secret_tag',
          'previous_secret_expires_at',
        ])('rejects a previous secret missing %s', async (column) => {
          await expect(
            insertWithPrevious({ ...previous(), [column]: null }),
          ).rejects.toMatchObject({
            code: '23514',
            constraint: 'endpoints_previous_secret_whole',
          });
        });

        it.each([
          {
            name: 'an 11-byte IV',
            change: { previous_secret_iv: Buffer.alloc(11) },
          },
          {
            name: 'a 12-byte tag',
            change: { previous_secret_tag: Buffer.alloc(12) },
          },
          {
            name: 'a 59-byte wrapped DEK',
            change: { previous_secret_wrapped_dek: Buffer.alloc(59) },
          },
          { name: 'an empty KEK id', change: { previous_secret_kek_id: '' } },
        ])('rejects a previous secret with $name', async ({ change }) => {
          await expect(
            insertWithPrevious({ ...previous(), ...change }),
          ).rejects.toMatchObject({
            code: '23514',
            constraint: 'endpoints_previous_secret_shape',
          });
        });
      });
    });

    it.each(['0', '-1', 'Infinity', 'NaN'])(
      'rejects a rate override of %s per second',
      async (rate) => {
        const tenantId = await insertTenant();

        await expect(
          pool.query(
            'INSERT INTO endpoints (tenant_id, url, signing_secret, rate_per_second) VALUES ($1, $2, $3, $4)',
            [tenantId, 'https://hooks.acme.test/in', 'whsec_test', rate],
          ),
        ).rejects.toMatchObject({ code: '23514' });
      },
    );

    it('rejects a burst override below one', async () => {
      const tenantId = await insertTenant();

      await expect(
        pool.query(
          'INSERT INTO endpoints (tenant_id, url, signing_secret, burst) VALUES ($1, $2, $3, $4)',
          [tenantId, 'https://hooks.acme.test/in', 'whsec_test', 0],
        ),
      ).rejects.toMatchObject({ code: '23514' });
    });

    it('accepts an endpoint with no override, or a fractional rate', async () => {
      const tenantId = await insertTenant();

      await expect(
        pool.query(
          'INSERT INTO endpoints (tenant_id, url, signing_secret, rate_per_second, burst) VALUES ($1, $2, $3, $4, $5), ($1, $2, $3, NULL, NULL)',
          [tenantId, 'https://hooks.acme.test/in', 'whsec_test', 0.5, 1],
        ),
      ).resolves.toMatchObject({ rowCount: 2 });
    });

    it('gives endpoints that predate the signing secret their own valid one', async () => {
      const adminUrl = inject('postgresAdminUrl');
      const name = `wdp_test_${randomUUID().replaceAll('-', '')}`;
      const admin = new pg.Client({ connectionString: adminUrl });
      await admin.connect();
      await admin.query(`CREATE DATABASE "${name}"`);
      const url = new URL(adminUrl);
      url.pathname = `/${name}`;
      // Only the migrations that existed before the signing secret.
      const oldDir = await mkdtemp(join(tmpdir(), 'wdp-migrations-'));
      const client = new pg.Client({ connectionString: url.toString() });
      try {
        for (const file of [
          '0001_tenants-and-api-keys.sql',
          '0002_endpoints-and-subscriptions.sql',
          '0003_events.sql',
        ]) {
          await copyFile(join(MIGRATIONS_DIR, file), join(oldDir, file));
        }
        await migrate(url.toString(), oldDir);
        await client.connect();
        const { rows: tenants } = await client.query<{ id: string }>(
          `INSERT INTO tenants (name) VALUES ('old') RETURNING id`,
        );
        for (let i = 0; i < 2; i++) {
          await client.query(
            'INSERT INTO endpoints (tenant_id, url) VALUES ($1, $2)',
            [tenants[0]?.id, 'https://hooks.acme.test/in'],
          );
        }

        await migrate(url.toString());

        const { rows } = await client.query<{ signing_secret: string }>(
          'SELECT signing_secret FROM endpoints',
        );
        expect(rows).toHaveLength(2);
        for (const row of rows) {
          expect(row.signing_secret).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
        }
        expect(rows[0]?.signing_secret).not.toBe(rows[1]?.signing_secret);
      } finally {
        await client.end();
        await rm(oldDir, { recursive: true, force: true });
        // Waits for the client above to be gone before dropping.
        await new Promise((resolve) => setTimeout(resolve, 100));
        await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
        await admin.end();
      }
    });
  });

  describe('subscriptions', () => {
    it('rejects subscribing the same endpoint to the same event type twice', async () => {
      const tenantId = await insertTenant();
      const endpointId = await insertEndpoint(tenantId);
      const subscribe = () =>
        pool.query(
          'INSERT INTO subscriptions (tenant_id, endpoint_id, event_type) VALUES ($1, $2, $3)',
          [tenantId, endpointId, 'invoice.paid'],
        );
      await subscribe();

      await expect(subscribe()).rejects.toMatchObject({ code: '23505' });
    });

    it('rejects a subscription whose tenant differs from its endpoint tenant', async () => {
      const owner = await insertTenant();
      const other = await insertTenant();
      const endpointId = await insertEndpoint(owner);

      await expect(
        pool.query(
          'INSERT INTO subscriptions (tenant_id, endpoint_id, event_type) VALUES ($1, $2, $3)',
          [other, endpointId, 'invoice.paid'],
        ),
      ).rejects.toMatchObject({ code: '23503' });
    });

    it('is removed together with its endpoint', async () => {
      const tenantId = await insertTenant();
      const endpointId = await insertEndpoint(tenantId);
      await pool.query(
        'INSERT INTO subscriptions (tenant_id, endpoint_id, event_type) VALUES ($1, $2, $3)',
        [tenantId, endpointId, 'invoice.paid'],
      );

      await pool.query('DELETE FROM endpoints WHERE id = $1', [endpointId]);

      const { rows } = await pool.query(
        'SELECT 1 FROM subscriptions WHERE endpoint_id = $1',
        [endpointId],
      );
      expect(rows).toHaveLength(0);
    });
  });

  describe('replays', () => {
    async function insertPublishedEvent(tenantId: string): Promise<string> {
      const eventId = randomUUID();
      await pool.query(
        `INSERT INTO events (event_id, tenant_id, request_hash, event_type, payload, published_at)
         VALUES ($1, $2, 'hash', 'invoice.paid', '{}', now())`,
        [eventId, tenantId],
      );
      return eventId;
    }

    const insertReplay = (
      tenantId: string,
      eventId: string,
      endpointId: string | null = null,
    ) =>
      pool.query(
        'INSERT INTO replays (replay_id, tenant_id, event_id, endpoint_id) VALUES ($1, $2, $3, $4)',
        [randomUUID(), tenantId, eventId, endpointId],
      );

    it('rejects a replay of an event that does not exist', async () => {
      const tenantId = await insertTenant();

      await expect(insertReplay(tenantId, randomUUID())).rejects.toMatchObject({
        code: '23503',
      });
    });

    it('rejects a replay narrowed to an endpoint of another tenant', async () => {
      const tenantId = await insertTenant();
      const eventId = await insertPublishedEvent(tenantId);
      const foreignEndpoint = await insertEndpoint(await insertTenant());

      await expect(
        insertReplay(tenantId, eventId, foreignEndpoint),
      ).rejects.toMatchObject({ code: '23503' });
    });

    it('is removed together with its endpoint', async () => {
      const tenantId = await insertTenant();
      const eventId = await insertPublishedEvent(tenantId);
      const endpointId = await insertEndpoint(tenantId);
      await insertReplay(tenantId, eventId, endpointId);

      await pool.query('DELETE FROM endpoints WHERE id = $1', [endpointId]);

      const { rows } = await pool.query(
        'SELECT 1 FROM replays WHERE event_id = $1',
        [eventId],
      );
      expect(rows).toHaveLength(0);
    });

    it('has a partial index covering only unpublished replays', async () => {
      const { rows } = await pool.query<{ indexdef: string }>(
        `SELECT indexdef FROM pg_indexes WHERE tablename = 'replays' AND indexname = 'replays_unpublished_idx'`,
      );

      expect(rows[0]?.indexdef).toContain('(created_at, replay_id)');
      expect(rows[0]?.indexdef).toContain('WHERE (published_at IS NULL)');
    });
  });

  describe('users', () => {
    const insertUser = (tenantId: string, email: string) =>
      pool.query(
        'INSERT INTO users (tenant_id, email, password_hash) VALUES ($1, $2, $3)',
        [tenantId, email, 'scrypt$hash'],
      );

    it('rejects a second user with the same email, even in another tenant', async () => {
      const email = `user-${randomUUID()}@acme.test`;
      await insertUser(await insertTenant(), email);

      await expect(
        insertUser(await insertTenant(), email),
      ).rejects.toMatchObject(
        { code: '23505' }, // unique_violation
      );
    });

    it('rejects an email that is not lower case, so the unique index is case-insensitive', async () => {
      await expect(
        insertUser(await insertTenant(), `Admin-${randomUUID()}@acme.test`),
      ).rejects.toMatchObject({ code: '23514' }); // check_violation
    });

    it('is removed together with its tenant', async () => {
      const tenantId = await insertTenant();
      await insertUser(tenantId, `user-${randomUUID()}@acme.test`);

      await pool.query('DELETE FROM tenants WHERE id = $1', [tenantId]);

      const { rowCount } = await pool.query(
        'SELECT 1 FROM users WHERE tenant_id = $1',
        [tenantId],
      );
      expect(rowCount).toBe(0);
    });
  });

  describe('api_keys', () => {
    it('rejects two keys with the same prefix', async () => {
      const tenantId = await insertTenant();
      const insertKey = () =>
        pool.query(
          'INSERT INTO api_keys (tenant_id, prefix, key_hash) VALUES ($1, $2, $3)',
          [tenantId, 'Ab3dEf9h', 'hash'],
        );
      await insertKey();

      await expect(insertKey()).rejects.toMatchObject({ code: '23505' });
    });
  });
});
