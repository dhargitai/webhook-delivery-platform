import { randomUUID } from 'node:crypto';
import { type Collection, type Document, MongoClient } from 'mongodb';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  inject,
  it,
} from 'vitest';
import type { AttemptQuery, StoredAttempt } from './attempt-history.js';
import type { AttemptRecord } from './attempt-log.js';
import type { AttemptCursor } from './cursor-codec.js';
import {
  attemptLogQuery,
  MongoAttemptHistory,
} from './mongo-attempt-history.js';
import { MongoAttemptLog } from './mongo-attempt-log.js';

const at = (seconds: number) => new Date(Date.UTC(2026, 11, 4, 9, 0, seconds));

const attempt = (overrides: Partial<AttemptRecord> = {}): AttemptRecord => ({
  tenantId: 'tenant-a',
  endpointId: 'endpoint-1',
  eventId: 'event-1',
  deliveryId: 'delivery-1',
  attemptNo: 1,
  ts: at(0),
  status: 'success',
  httpStatus: 200,
  latencyMs: 12,
  responseSnippet: 'ok',
  ...overrides,
});

const failed = (overrides: Partial<AttemptRecord> = {}): AttemptRecord => {
  const { httpStatus: _status, responseSnippet: _snippet, ...rest } = attempt();
  return {
    ...rest,
    status: 'failure',
    error: 'timeout',
    latencyMs: 10_000,
    ...overrides,
  };
};

describe('MongoAttemptHistory (real MongoDB)', () => {
  const dbName = `wdp_test_${randomUUID().replaceAll('-', '')}`;
  let client: MongoClient;
  let collection: Collection<Document>;
  let log: MongoAttemptLog;
  let history: MongoAttemptHistory;

  beforeAll(async () => {
    client = await MongoClient.connect(inject('mongoUrl'));
    collection = client.db(dbName).collection('attempts');
    log = new MongoAttemptLog(collection);
    history = new MongoAttemptHistory(collection);
    await log.ensureIndexes();
  });

  beforeEach(async () => {
    await collection.deleteMany({});
  });

  afterAll(async () => {
    await client.db(dbName).dropDatabase();
    await client.close();
  });

  async function seed(records: AttemptRecord[]): Promise<void> {
    for (const record of records) await log.record(record);
  }

  /**
   * The ids of a tenant's attempts in log order, newest first, ties on `ts`
   * broken by `_id`, worked out here from the raw documents rather than by
   * the query under test.
   */
  async function expectedOrder(tenantId: string): Promise<string[]> {
    const docs = await collection.find({ tenant_id: tenantId }).toArray();
    return docs
      .map((doc) => ({
        id: String(doc._id),
        ts: (doc['ts'] as Date).getTime(),
      }))
      .sort((a, b) => b.ts - a.ts || (a.id < b.id ? 1 : -1))
      .map((doc) => doc.id);
  }

  /** Follows the pages to the end, as a client following its cursors would. */
  async function readAll(
    query: Omit<AttemptQuery, 'after'>,
  ): Promise<{ pages: StoredAttempt[][]; ids: string[] }> {
    const pages: StoredAttempt[][] = [];
    let after: AttemptCursor | undefined;
    for (;;) {
      const page = await history.list({ ...query, after });
      pages.push(page.attempts);
      const last = page.attempts.at(-1);
      if (!page.hasMore || last === undefined) break;
      after = { ts: last.ts, id: last.id };
      if (pages.length > 20) throw new Error('paging never ends');
    }
    return { pages, ids: pages.flat().map((a) => a.id) };
  }

  it('reads back the replay an attempt belongs to, and none on an original attempt', async () => {
    await seed([
      attempt({ ts: at(1) }),
      attempt({ ts: at(2), replayId: '018f0000-0000-7000-8000-0000000000aa' }),
    ]);

    const { attempts } = await history.list({
      tenantId: 'tenant-a',
      limit: 10,
    });

    expect(attempts[0]?.replayId).toBe('018f0000-0000-7000-8000-0000000000aa');
    expect(attempts[1]).not.toHaveProperty('replayId');
  });

  describe('paging', () => {
    it('returns every attempt exactly once, newest first, attempts sharing a millisecond included', async () => {
      // Three attempts in one millisecond, one page boundary falls among them.
      await seed([
        attempt({ ts: at(1) }),
        attempt({ ts: at(2) }),
        attempt({ ts: at(3), attemptNo: 1 }),
        attempt({ ts: at(3), attemptNo: 2 }),
        attempt({ ts: at(3), attemptNo: 3 }),
        attempt({ ts: at(4) }),
        attempt({ ts: at(5) }),
      ]);

      const { pages, ids } = await readAll({ tenantId: 'tenant-a', limit: 2 });

      expect(ids).toEqual(await expectedOrder('tenant-a'));
      expect(pages.map((page) => page.length)).toEqual([2, 2, 2, 1]);
    });

    it('says there is no more when exactly the page size is left', async () => {
      await seed([attempt({ ts: at(1) }), attempt({ ts: at(2) })]);

      const page = await history.list({ tenantId: 'tenant-a', limit: 2 });

      expect(page.attempts).toHaveLength(2);
      expect(page.hasMore).toBe(false);
    });

    it('says there is more, without returning it, when one more attempt exists', async () => {
      await seed([
        attempt({ ts: at(1) }),
        attempt({ ts: at(2) }),
        attempt({ ts: at(3) }),
      ]);

      const page = await history.list({ tenantId: 'tenant-a', limit: 2 });

      expect(page.attempts).toHaveLength(2);
      expect(page.hasMore).toBe(true);
    });
  });

  describe('filters', () => {
    beforeEach(async () => {
      await seed([
        attempt({ ts: at(1), endpointId: 'endpoint-1', eventId: 'event-1' }),
        failed({ ts: at(2), endpointId: 'endpoint-1', eventId: 'event-2' }),
        attempt({ ts: at(3), endpointId: 'endpoint-2', eventId: 'event-1' }),
        failed({ ts: at(4), endpointId: 'endpoint-2', eventId: 'event-2' }),
      ]);
    });

    const matching = async (query: Omit<AttemptQuery, 'tenantId' | 'limit'>) =>
      (await history.list({ tenantId: 'tenant-a', limit: 50, ...query }))
        .attempts;

    it('narrows to one endpoint', async () => {
      const found = await matching({ endpointId: 'endpoint-2' });

      expect(found.map((a) => a.endpointId)).toEqual([
        'endpoint-2',
        'endpoint-2',
      ]);
    });

    it('narrows to one status', async () => {
      const found = await matching({ status: 'failure' });

      expect(found.map((a) => a.ts)).toEqual([at(4), at(2)]);
    });

    it('narrows to one event', async () => {
      const found = await matching({ eventId: 'event-1' });

      expect(found.map((a) => a.ts)).toEqual([at(3), at(1)]);
    });

    it('combines filters', async () => {
      const found = await matching({
        endpointId: 'endpoint-1',
        status: 'failure',
      });

      expect(found.map((a) => a.ts)).toEqual([at(2)]);
    });
  });

  describe('tenant isolation', () => {
    it('never returns another tenant’s attempts, even with a cursor taken from that tenant', async () => {
      await seed([
        attempt({ tenantId: 'tenant-b', ts: at(1) }),
        attempt({ tenantId: 'tenant-a', ts: at(2) }),
        attempt({ tenantId: 'tenant-a', ts: at(3) }),
        attempt({ tenantId: 'tenant-b', ts: at(4) }),
      ]);
      const aPage = await history.list({ tenantId: 'tenant-a', limit: 1 });
      const [aFirst] = aPage.attempts;
      expect(aFirst).toBeDefined();

      const page = await history.list({
        tenantId: 'tenant-b',
        limit: 50,
        after: { ts: aFirst?.ts ?? at(0), id: aFirst?.id ?? '' },
      });

      expect(page.attempts.map((a) => a.tenantId)).toEqual(['tenant-b']);
    });
  });

  describe('the attempts it returns', () => {
    it('reads a success back as it was recorded, with its id', async () => {
      const recorded = attempt({ ts: at(7) });
      await seed([recorded]);

      const [found] = (await history.list({ tenantId: 'tenant-a', limit: 1 }))
        .attempts;

      const [doc] = await collection.find({}).toArray();
      expect(found).toEqual({ ...recorded, id: String(doc?._id) });
    });

    it('reads a failure back without the fields it never had', async () => {
      const recorded = failed({ ts: at(7) });
      await seed([recorded]);

      const [found] = (await history.list({ tenantId: 'tenant-a', limit: 1 }))
        .attempts;

      const [doc] = await collection.find({}).toArray();
      expect(found).toEqual({ ...recorded, id: String(doc?._id) });
      expect(Object.keys(found ?? {})).not.toContain('httpStatus');
      expect(Object.keys(found ?? {})).not.toContain('responseSnippet');
    });
  });

  describe('query plans', () => {
    // Every combination of the three filters, each with and without a cursor.
    const filterSets: Omit<AttemptQuery, 'tenantId' | 'limit' | 'after'>[] = [];
    for (const endpointId of [undefined, 'endpoint-1']) {
      for (const status of [undefined, 'failure'] as const) {
        for (const eventId of [undefined, 'event-1']) {
          filterSets.push({
            ...(endpointId && { endpointId }),
            ...(status && { status }),
            ...(eventId && { eventId }),
          });
        }
      }
    }
    const cases = filterSets.flatMap((filters) =>
      [false, true].map(
        (withCursor) =>
          [
            `${JSON.stringify(filters)}${withCursor ? ' after a cursor' : ''}`,
            filters,
            withCursor,
          ] as const,
      ),
    );

    beforeEach(async () => {
      await seed([
        attempt({ ts: at(1) }),
        failed({ ts: at(2) }),
        attempt({ ts: at(3), endpointId: 'endpoint-2', eventId: 'event-2' }),
      ]);
    });

    it.each(cases)(
      'serves %s from an index scan, newest first, without sorting',
      async (_name, filters, withCursor) => {
        const query = attemptLogQuery({
          tenantId: 'tenant-a',
          limit: 50,
          ...filters,
          ...(withCursor && {
            after: { ts: at(2), id: '6750a1b2c3d4e5f6a7b8c9d0' },
          }),
        });

        const plan = await collection
          .find(query.filter)
          .sort(query.sort)
          .limit(query.limit)
          .explain('queryPlanner');

        const winning = JSON.stringify(
          (plan['queryPlanner'] as Document)['winningPlan'],
        );
        expect(winning).toContain('IXSCAN');
        expect(winning).not.toMatch(/"stage":"SORT/);
        expect(winning).not.toContain('COLLSCAN');
      },
    );

    it('fetches one row past the page, to know whether there is more', () => {
      expect(attemptLogQuery({ tenantId: 'tenant-a', limit: 50 }).limit).toBe(
        51,
      );
    });
  });
});
