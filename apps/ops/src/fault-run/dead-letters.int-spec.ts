import {
  BrokerConnection,
  ConfirmPublisher,
  declareTopology,
  DELIVERY_EXHAUSTED,
  encodeMessage,
  FAILURE_KIND_HEADER,
  FAILURE_REASON_HEADER,
  type TopologyNames,
} from '@wdp/messaging';
import { testingNamespace } from '@wdp/messaging/testing';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  inject,
  it,
} from 'vitest';
import { readDeadLetters } from './dead-letters.js';

function job(tenantId: string, eventId: string, endpointId = 'endpoint-1') {
  return {
    deliveryId: `${eventId}-${endpointId}`,
    eventId,
    tenantId,
    endpointId,
    eventType: 'invoice.paid',
    payload: { n: 1 },
    attemptNo: 8,
  };
}

describe('readDeadLetters (real RabbitMQ)', () => {
  let conn: BrokerConnection;
  let names: TopologyNames;
  let publisher: ConfirmPublisher;

  beforeAll(async () => {
    conn = await BrokerConnection.connect(inject('rabbitUrl'), () => undefined);
  });

  beforeEach(async () => {
    // A namespace per test, so each starts with an empty DLQ.
    const setup = await conn.createChannel();
    names = await declareTopology(setup, {
      laneCount: 1,
      namespace: testingNamespace(),
    });
    await setup.close();
    publisher = new ConfirmPublisher(await conn.createConfirmChannel());
  });

  afterAll(async () => {
    await conn.close();
  });

  async function deadLetter(
    body: unknown,
    headers: Record<string, unknown> = {},
  ): Promise<void> {
    await publisher.publish(names.deadLetterExchange, '', encodeMessage(body), {
      messageId: `m-${Math.random()}`,
      headers,
    });
  }

  async function depth(): Promise<number> {
    const channel = await conn.createChannel();
    try {
      return (await channel.checkQueue(names.deadLetterQueue)).messageCount;
    } finally {
      await channel.close();
    }
  }

  it("returns the run's dead-lettered jobs with their failure reason", async () => {
    await deadLetter(job('tenant-a', 'event-1'), {
      [FAILURE_KIND_HEADER]: DELIVERY_EXHAUSTED,
      [FAILURE_REASON_HEADER]: 'http_error: HTTP 500',
    });
    await deadLetter(job('tenant-b', 'event-2', 'endpoint-2'), {
      [FAILURE_REASON_HEADER]: 'timeout: no answer',
    });

    const read = await readDeadLetters(conn, names.deadLetterQueue, {
      tenantIds: ['tenant-a', 'tenant-b'],
    });

    expect(read.deadLetters).toEqual([
      {
        eventId: 'event-1',
        endpointId: 'endpoint-1',
        reason: 'http_error: HTTP 500',
      },
      {
        eventId: 'event-2',
        endpointId: 'endpoint-2',
        reason: 'timeout: no answer',
      },
    ]);
  });

  it('names a job the consumer rejected without a reason', async () => {
    await deadLetter(job('tenant-a', 'event-1'));

    const read = await readDeadLetters(conn, names.deadLetterQueue, {
      tenantIds: ['tenant-a'],
    });

    expect(read.deadLetters).toEqual([
      { eventId: 'event-1', endpointId: 'endpoint-1', reason: '(none)' },
    ]);
  });

  it("leaves out other tenants' jobs, and counts what is not a job at all", async () => {
    await deadLetter(job('tenant-a', 'ours'));
    await deadLetter(job('someone-else', 'theirs'));
    await deadLetter({
      eventId: 'event-9',
      tenantId: 'tenant-a',
      eventType: 'invoice.paid',
      payload: {},
      createdAt: '2026-12-17T12:00:00.000Z',
    });
    await deadLetter('not json at all');

    const read = await readDeadLetters(conn, names.deadLetterQueue, {
      tenantIds: ['tenant-a'],
    });

    expect(read.deadLetters.map((d) => d.eventId)).toEqual(['ours']);
    expect(read.notJobs).toBe(2);
  });

  it('leaves every message in the queue, the shared DLQ of the whole stack', async () => {
    await deadLetter(job('tenant-a', 'event-1'));
    await deadLetter(job('someone-else', 'event-2'));
    await deadLetter('not json at all');

    await readDeadLetters(conn, names.deadLetterQueue, {
      tenantIds: ['tenant-a'],
    });
    const again = await readDeadLetters(conn, names.deadLetterQueue, {
      tenantIds: ['tenant-a'],
    });

    expect(again.deadLetters).toHaveLength(1);
    expect(await depth()).toBe(3);
  });
});
