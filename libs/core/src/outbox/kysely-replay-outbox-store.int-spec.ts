import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  inject,
  it,
} from 'vitest';
import { createDatabase, type Database } from '../db/database.js';
import {
  createTestDatabase,
  type TestDatabase,
} from '../testing/test-database.js';
import { KyselyReplayOutboxStore } from './kysely-replay-outbox-store.js';

describe('KyselyReplayOutboxStore (real Postgres)', () => {
  let testDb: TestDatabase;
  let db: Kysely<Database>;
  let store: KyselyReplayOutboxStore;
  let tenantId: string;
  let endpointId: string;
  let eventId: string;
  const eventCreatedAt = new Date('2026-12-01T10:00:00.000Z');

  beforeAll(async () => {
    testDb = await createTestDatabase(inject('postgresAdminUrl'));
    db = createDatabase(testDb.url, { maxConnections: 20 });
    store = new KyselyReplayOutboxStore(db);
    tenantId = (
      await db
        .insertInto('tenants')
        .values({ name: 'replay-outbox-tests' })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    endpointId = (
      await db
        .insertInto('endpoints')
        .values({
          tenant_id: tenantId,
          url: 'https://hooks.acme.test/in',
          signing_secret: 'whsec_test',
        })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    eventId = randomUUID();
    await db
      .insertInto('events')
      .values({
        event_id: eventId,
        tenant_id: tenantId,
        idempotency_key: null,
        request_hash: 'hash',
        event_type: 'invoice.paid',
        payload: JSON.stringify({ invoice: 'INV-42' }),
        created_at: eventCreatedAt,
        published_at: eventCreatedAt,
      })
      .execute();
  });

  beforeEach(async () => {
    // The store reads every tenant's replays, so each test starts from none.
    await db.deleteFrom('replays').execute();
  });

  afterAll(async () => {
    await db.destroy();
    await testDb.drop();
  });

  /** Adds replays of the event with increasing creation times, which fix the order. */
  async function addReplays(
    count: number,
    {
      published = false,
      endpoint,
    }: { published?: boolean; endpoint?: string } = {},
  ): Promise<string[]> {
    const ids: string[] = [];
    const base = Date.now() - 1_000_000;
    for (let i = 0; i < count; i++) {
      const replayId = randomUUID();
      ids.push(replayId);
      await db
        .insertInto('replays')
        .values({
          replay_id: replayId,
          tenant_id: tenantId,
          event_id: eventId,
          endpoint_id: endpoint ?? null,
          created_at: new Date(base + i * 1_000),
          published_at: published ? new Date() : null,
        })
        .execute();
    }
    return ids;
  }

  const unpublishedIds = async () =>
    (
      await db
        .selectFrom('replays')
        .select('replay_id')
        .where('published_at', 'is', null)
        .orderBy('created_at')
        .execute()
    ).map((r) => r.replay_id);

  const replayIdsOf = (events: { replay?: { replayId: string } }[]) =>
    events.flatMap((e) => (e.replay ? [e.replay.replayId] : []));

  function withinTwoSeconds<T>(promise: Promise<T>): Promise<T> {
    return Promise.race([
      promise,
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error('batch blocked on rows another batch holds')),
          2_000,
        ),
      ),
    ]);
  }

  function gate() {
    let open: () => void = () => undefined;
    const closed = new Promise<void>((resolve) => {
      open = resolve;
    });
    return { closed, open };
  }

  it('hands out unpublished replays oldest first and skips published ones', async () => {
    const ids = await addReplays(4);
    await addReplays(2, { published: true });

    const seen = await store.processBatch(100, async (batch) =>
      replayIdsOf(batch.events),
    );

    expect(seen).toEqual(ids);
  });

  it('honours the batch size', async () => {
    const ids = await addReplays(5);

    const taken = await store.processBatch(3, async (batch) =>
      replayIdsOf(batch.events),
    );

    expect(taken).toEqual(ids.slice(0, 3));
  });

  it("carries its event's tenant, type, payload and creation time, and the endpoint it is narrowed to", async () => {
    const [narrowed] = await addReplays(1, { endpoint: endpointId });

    const events = await store.processBatch(10, async (batch) => batch.events);

    expect(events).toEqual([
      {
        eventId,
        tenantId,
        eventType: 'invoice.paid',
        payload: { invoice: 'INV-42' },
        createdAt: eventCreatedAt,
        replay: { replayId: narrowed, endpointId },
      },
    ]);
  });

  it('leaves out the endpoint of a replay of the whole event', async () => {
    await addReplays(1);

    const [event] = await store.processBatch(10, async (b) => b.events);

    expect(event?.replay).not.toHaveProperty('endpointId');
  });

  it('marks replays by their own id, two replays of one event included, so they are not handed out again', async () => {
    const ids = await addReplays(3);

    await store.processBatch(100, async (batch) => {
      await batch.markPublished([ids[0] ?? '', ids[1] ?? '']);
    });

    expect(await unpublishedIds()).toEqual([ids[2]]);
    const row = await db
      .selectFrom('replays')
      .select('published_at')
      .where('replay_id', '=', ids[0] ?? '')
      .executeTakeFirstOrThrow();
    expect(row.published_at).toBeInstanceOf(Date);
  });

  it('keeps every replay unpublished when the batch work fails after marking', async () => {
    const ids = await addReplays(2);

    await expect(
      store.processBatch(100, async (batch) => {
        await batch.markPublished(ids);
        throw new Error('crashed after marking, before commit');
      }),
    ).rejects.toThrow('crashed after marking');

    expect(await unpublishedIds()).toEqual(ids);
  });

  it('gives concurrent batches disjoint replays, without waiting for each other', async () => {
    const ids = await addReplays(10);
    const held = gate();
    const firstHasReplays = gate();

    const first = store.processBatch(5, async (batch) => {
      firstHasReplays.open();
      await held.closed;
      return replayIdsOf(batch.events);
    });
    await firstHasReplays.closed;
    let second: string[];
    try {
      second = await withinTwoSeconds(
        store.processBatch(5, async (batch) => replayIdsOf(batch.events)),
      );
    } finally {
      held.open();
    }
    const firstIds = await first;

    expect(firstIds).toHaveLength(5);
    expect(second).toHaveLength(5);
    expect([...firstIds, ...second].sort()).toEqual([...ids].sort());
  });
});
