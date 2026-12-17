import { randomUUID } from 'node:crypto';
import { type AttemptRecord, MongoAttemptLog } from '@wdp/core';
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
import { faultAttemptsFilter, readFaultAttempts } from './fault-attempts.js';

const since = new Date('2026-12-17T12:00:00.000Z');
const after = (ms: number) => new Date(since.getTime() + ms);

function record(overrides: Partial<AttemptRecord>): AttemptRecord {
  return {
    tenantId: 'tenant-a',
    endpointId: 'endpoint-1',
    eventId: 'event-1',
    deliveryId: 'delivery-1',
    attemptNo: 1,
    ts: after(1_000),
    status: 'success',
    httpStatus: 200,
    latencyMs: 20,
    ...overrides,
  };
}

describe('readFaultAttempts (real MongoDB)', () => {
  const dbName = `wdp_test_${randomUUID().replaceAll('-', '')}`;
  let client: MongoClient;
  let collection: Collection<Document>;
  let log: MongoAttemptLog;

  beforeAll(async () => {
    client = await MongoClient.connect(inject('mongoUrl'));
    collection = client.db(dbName).collection('attempts');
    // The worker's own writer and indexes, so the field names and the index
    // the query relies on are the real ones.
    log = new MongoAttemptLog(collection);
    await log.ensureIndexes();
  });

  beforeEach(async () => {
    await collection.deleteMany({});
  });

  afterAll(async () => {
    await client.db(dbName).dropDatabase();
    await client.close();
  });

  it('reads every attempt of the run, whatever its number', async () => {
    await log.record(record({ attemptNo: 1, status: 'failure' }));
    await log.record(record({ attemptNo: 2, status: 'failure' }));
    await log.record(record({ attemptNo: 8, ts: after(9_000) }));

    const attempts = await readFaultAttempts(collection, {
      tenantIds: ['tenant-a'],
      since,
    });

    expect(attempts.map((a) => a.attemptNo).sort((a, b) => a - b)).toEqual([
      1, 2, 8,
    ]);
    expect(attempts).toContainEqual({
      eventId: 'event-1',
      endpointId: 'endpoint-1',
      attemptNo: 8,
      status: 'success',
      ts: after(9_000),
      called: true,
    });
  });

  it("leaves out other tenants' attempts and those from before the run", async () => {
    await log.record(record({ eventId: 'ours' }));
    await log.record(record({ eventId: 'theirs', tenantId: 'tenant-b' }));
    await log.record(record({ eventId: 'earlier', ts: after(-1) }));

    const attempts = await readFaultAttempts(collection, {
      tenantIds: ['tenant-a'],
      since,
    });

    expect(attempts.map((a) => a.eventId)).toEqual(['ours']);
  });

  it('marks a circuit-open failure as making no call, and any other as a call', async () => {
    await log.record(
      record({
        eventId: 'parked',
        status: 'failure',
        error: 'circuit_open: circuit reopens in 52 s',
        httpStatus: undefined,
        latencyMs: 0,
      }),
    );
    await log.record(
      record({
        eventId: 'timed-out',
        status: 'failure',
        error: 'timeout: no answer within 10000 ms',
        httpStatus: undefined,
      }),
    );
    await log.record(
      record({
        eventId: 'refused',
        status: 'failure',
        error: 'http_error: HTTP 500',
        httpStatus: 500,
      }),
    );

    const attempts = await readFaultAttempts(collection, {
      tenantIds: ['tenant-a'],
      since,
    });

    const called = Object.fromEntries(
      attempts.map((a) => [a.eventId, a.called]),
    );
    expect(called).toEqual({ parked: false, 'timed-out': true, refused: true });
  });

  const valid = {
    tenant_id: 'tenant-a',
    event_id: 'e1',
    endpoint_id: 'ep1',
    attempt_no: 1,
    status: 'success',
    ts: after(1_000),
  };

  it.each([
    { field: 'event_id', document: { ...valid, event_id: undefined } },
    { field: 'endpoint_id', document: { ...valid, endpoint_id: 7 } },
    { field: 'attempt_no', document: { ...valid, attempt_no: '1' } },
    { field: 'status', document: { ...valid, status: 'pending' } },
  ])('refuses a document with a bad $field', async ({ field, document }) => {
    await collection.insertOne(document);

    await expect(
      readFaultAttempts(collection, { tenantIds: ['tenant-a'], since }),
    ).rejects.toThrow(field);
  });

  it('is served by the tenant index, never a collection scan', async () => {
    await log.record(record({}));

    const plan = await collection
      .find(faultAttemptsFilter({ tenantIds: ['tenant-a'], since }))
      .explain('queryPlanner');

    const winning = JSON.stringify(
      (plan['queryPlanner'] as Document)['winningPlan'],
    );
    // The tenant index, not the TTL index on `ts` alone, which would read
    // every tenant's attempts since the run started.
    expect(winning).toContain('"indexName":"tenant_ts_idx"');
    expect(winning).not.toContain('COLLSCAN');
  });
});
