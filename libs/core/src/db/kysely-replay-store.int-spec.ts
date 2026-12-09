import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  createTestDatabase,
  type TestDatabase,
} from '../testing/test-database.js';
import { createDatabase, type Database } from './database.js';
import { KyselyReplayStore } from './kysely-replay-store.js';

describe('KyselyReplayStore (real Postgres)', () => {
  let testDb: TestDatabase;
  let db: Kysely<Database>;
  let store: KyselyReplayStore;

  beforeAll(async () => {
    testDb = await createTestDatabase(inject('postgresAdminUrl'));
    db = createDatabase(testDb.url);
    store = new KyselyReplayStore(db);
  });

  afterAll(async () => {
    await db.destroy();
    await testDb.drop();
  });

  async function createTenant(): Promise<string> {
    const row = await db
      .insertInto('tenants')
      .values({ name: `tenant-${randomUUID()}` })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  async function createEvent(tenantId: string): Promise<string> {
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
        published_at: new Date(),
      })
      .execute();
    return eventId;
  }

  async function createEndpoint(tenantId: string): Promise<string> {
    const row = await db
      .insertInto('endpoints')
      .values({
        tenant_id: tenantId,
        url: 'https://hooks.acme.test/in',
        signing_secret: 'whsec_test',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  const storedReplays = (eventId: string) =>
    db
      .selectFrom('replays')
      .select([
        'replay_id',
        'tenant_id',
        'event_id',
        'endpoint_id',
        'published_at',
      ])
      .where('event_id', '=', eventId)
      .execute();

  it('stores a replay of a whole event, unpublished', async () => {
    const tenantId = await createTenant();
    const eventId = await createEvent(tenantId);
    const replayId = randomUUID();

    expect(await store.create({ replayId, tenantId, eventId })).toBe('created');

    expect(await storedReplays(eventId)).toEqual([
      {
        replay_id: replayId,
        tenant_id: tenantId,
        event_id: eventId,
        endpoint_id: null,
        published_at: null,
      },
    ]);
  });

  it('stores a replay narrowed to one endpoint', async () => {
    const tenantId = await createTenant();
    const eventId = await createEvent(tenantId);
    const endpointId = await createEndpoint(tenantId);
    const replayId = randomUUID();

    expect(
      await store.create({ replayId, tenantId, eventId, endpointId }),
    ).toBe('created');

    expect((await storedReplays(eventId))[0]?.endpoint_id).toBe(endpointId);
  });

  it('keeps every replay of the same event as its own row', async () => {
    const tenantId = await createTenant();
    const eventId = await createEvent(tenantId);

    await store.create({ replayId: randomUUID(), tenantId, eventId });
    await store.create({ replayId: randomUUID(), tenantId, eventId });

    expect(await storedReplays(eventId)).toHaveLength(2);
  });

  it('finds no event that does not exist, and stores nothing', async () => {
    const tenantId = await createTenant();
    const eventId = randomUUID();

    expect(
      await store.create({ replayId: randomUUID(), tenantId, eventId }),
    ).toBe('event_not_found');
    expect(await storedReplays(eventId)).toEqual([]);
  });

  it('finds no event of another tenant, and stores nothing', async () => {
    const owner = await createTenant();
    const other = await createTenant();
    const eventId = await createEvent(owner);

    expect(
      await store.create({ replayId: randomUUID(), tenantId: other, eventId }),
    ).toBe('event_not_found');
    expect(await storedReplays(eventId)).toEqual([]);
  });

  it('finds no endpoint that does not exist, and stores nothing', async () => {
    const tenantId = await createTenant();
    const eventId = await createEvent(tenantId);

    expect(
      await store.create({
        replayId: randomUUID(),
        tenantId,
        eventId,
        endpointId: randomUUID(),
      }),
    ).toBe('endpoint_not_found');
    expect(await storedReplays(eventId)).toEqual([]);
  });

  it('finds no endpoint of another tenant, and stores nothing', async () => {
    const tenantId = await createTenant();
    const eventId = await createEvent(tenantId);
    const foreignEndpoint = await createEndpoint(await createTenant());

    expect(
      await store.create({
        replayId: randomUUID(),
        tenantId,
        eventId,
        endpointId: foreignEndpoint,
      }),
    ).toBe('endpoint_not_found');
    expect(await storedReplays(eventId)).toEqual([]);
  });

  it('reports the missing event first when neither event nor endpoint exists', async () => {
    const tenantId = await createTenant();

    expect(
      await store.create({
        replayId: randomUUID(),
        tenantId,
        eventId: randomUUID(),
        endpointId: randomUUID(),
      }),
    ).toBe('event_not_found');
  });

  it('loses an event’s replays when the event is purged', async () => {
    const tenantId = await createTenant();
    const eventId = await createEvent(tenantId);
    await store.create({ replayId: randomUUID(), tenantId, eventId });

    await db.deleteFrom('events').where('event_id', '=', eventId).execute();

    expect(await storedReplays(eventId)).toEqual([]);
  });
});
