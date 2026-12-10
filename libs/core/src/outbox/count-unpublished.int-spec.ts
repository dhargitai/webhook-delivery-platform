import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createDatabase, type Database } from '../db/database.js';
import {
  createTestDatabase,
  type TestDatabase,
} from '../testing/test-database.js';
import { countUnpublished } from './count-unpublished.js';

describe('countUnpublished (real Postgres)', () => {
  let testDb: TestDatabase;
  let db: Kysely<Database>;
  let tenantId: string;

  beforeAll(async () => {
    testDb = await createTestDatabase(inject('postgresAdminUrl'));
    db = createDatabase(testDb.url);
    tenantId = (
      await db
        .insertInto('tenants')
        .values({ name: 'count-unpublished-tests' })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
  });

  afterAll(async () => {
    await db.destroy();
    await testDb.drop();
  });

  async function addEvent(published: boolean): Promise<string> {
    const eventId = randomUUID();
    await db
      .insertInto('events')
      .values({
        event_id: eventId,
        tenant_id: tenantId,
        idempotency_key: null,
        request_hash: 'hash',
        event_type: 'invoice.paid',
        payload: JSON.stringify({ invoice: 'INV-42' }),
        created_at: new Date(),
        published_at: published ? new Date() : null,
      })
      .execute();
    return eventId;
  }

  async function addReplay(eventId: string, published: boolean) {
    await db
      .insertInto('replays')
      .values({
        replay_id: randomUUID(),
        tenant_id: tenantId,
        event_id: eventId,
        endpoint_id: null,
        created_at: new Date(),
        published_at: published ? new Date() : null,
      })
      .execute();
  }

  it('is zero for an empty outbox', async () => {
    expect(await countUnpublished(db)).toBe(0);
  });

  it('counts the unpublished events and replays together, and no published row', async () => {
    const replayed = await addEvent(true);
    await addEvent(true);
    await addEvent(false);
    await addEvent(false);
    await addEvent(false);
    await addReplay(replayed, false);
    await addReplay(replayed, false);
    await addReplay(replayed, true);

    // 3 events and 2 replays wait for the relay.
    expect(await countUnpublished(db)).toBe(5);
  });
});
