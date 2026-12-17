import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test, type TestingModule } from '@nestjs/testing';
import {
  createDatabase,
  type Database,
  type DeliveryJob,
  LaneRouter,
} from '@wdp/core';
import {
  createTestDatabase,
  type TestDatabase,
  sealedEndpointRow,
  testCipher,
  testKek,
} from '@wdp/core/testing';
import {
  BrokerConnection,
  ConfirmPublisher,
  decodeMessage,
  declareTopology,
  deliveryRequestedSchema,
  encodeMessage,
  RETRY_READY_ROUTING_KEY,
  topologyNames,
  type TopologyNames,
} from '@wdp/messaging';
import { eventually, testingNamespace } from '@wdp/messaging/testing';
import type { Channel } from 'amqplib';
import { Redis } from 'ioredis';
import type { Kysely } from 'kysely';
import { type Collection, type Document, MongoClient } from 'mongodb';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

// The worker opens endpoint secrets with this key; the spec seals them with it.
const KEK = testKek();
const cipher = testCipher(KEK);

const LANES = 4;

// The PRD's test settings: the shortest park is 20 ms, so a job parked every
// park delay would come back about 100 times during a 2 s cooldown.
const TIME_SCALE = 1000;
const RETRY_MIN_DELAY_MS = 20;

// Longer than the cooldowns that should be waited out, shorter than the one
// that should not. The park delays then run 20, 40, ... 2560 ms.
const CIRCUIT_DEFERRAL_BUDGET_MS = 3_000;
const COOLDOWN_MS = 2_000;

describe('parking until an open circuit can reopen, in the worker (real Postgres, RabbitMQ, MongoDB and Redis)', () => {
  const namespace = testingNamespace();
  const names: TopologyNames = topologyNames(namespace);
  const lanes = new LaneRouter(LANES);
  const mongoDbName = `wdp_test_${randomUUID().replaceAll('-', '')}`;
  let mongo: MongoClient;
  let attempts: Collection<Document>;
  let testDb: TestDatabase;
  let db: Kysely<Database>;
  let conn: BrokerConnection;
  let publisher: ConfirmPublisher;
  let redis: Redis;
  let worker: TestingModule;
  let receiverServer: Server;
  let receiverBase: string;
  let tenantId: string;
  // When each request reached the receiver, by webhook id.
  const hits = new Map<string, number>();

  beforeAll(async () => {
    testDb = await createTestDatabase(inject('postgresAdminUrl'));
    db = createDatabase(testDb.url);
    mongo = await MongoClient.connect(inject('mongoUrl'));
    attempts = mongo.db(mongoDbName).collection('attempts');
    redis = new Redis(inject('redisUrl'));
    conn = await BrokerConnection.connect(inject('rabbitUrl'), () => undefined);
    const setup = await conn.createChannel();
    await declareTopology(setup, { laneCount: LANES, namespace });
    await setup.close();
    publisher = new ConfirmPublisher(await conn.createConfirmChannel());

    receiverServer = createServer((req, res) => {
      hits.set(String(req.headers['webhook-id']), Date.now());
      req.resume();
      req.on('end', () => res.end('ok'));
    });
    await new Promise<void>((resolve) =>
      receiverServer.listen(0, '127.0.0.1', resolve),
    );
    const { port } = receiverServer.address() as AddressInfo;
    receiverBase = `http://localhost:${port}/hook`;

    // The config module validates the environment while the worker module is
    // evaluated, so the import comes after the environment is set.
    process.env.DATABASE_URL = testDb.url;
    process.env.RABBITMQ_URL = inject('rabbitUrl');
    process.env.MONGO_URL = inject('mongoUrl');
    process.env.REDIS_URL = inject('redisUrl');
    process.env.MONGO_DB = mongoDbName;
    process.env.BROKER_NAMESPACE = namespace;
    process.env.LANE_COUNT = String(LANES);
    process.env.SSRF_ALLOW_HOSTS = 'localhost';
    process.env.SECRETS_KEK_V1 = KEK;
    process.env.TIME_SCALE = String(TIME_SCALE);
    process.env.RETRY_MIN_DELAY_MS = String(RETRY_MIN_DELAY_MS);
    process.env.CIRCUIT_DEFERRAL_BUDGET_MS = String(CIRCUIT_DEFERRAL_BUDGET_MS);
    const { WorkerModule } = await import('./worker.module.js');
    worker = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    await worker.init();

    const tenant = await db
      .insertInto('tenants')
      .values({ name: `tenant-${randomUUID()}` })
      .returning('id')
      .executeTakeFirstOrThrow();
    tenantId = tenant.id;
  });

  afterAll(async () => {
    await worker.close();
    await new Promise<void>((resolve) => receiverServer.close(() => resolve()));
    await conn.close();
    redis.disconnect();
    await db.destroy();
    await testDb.drop();
    await mongo.db(mongoDbName).dropDatabase();
    await mongo.close();
  });

  /**
   * A healthy endpoint whose circuit has just opened for `cooldownMs`, as
   * after a trip. Returns when it can half-open, on this process's clock.
   */
  async function addEndpointBehindOpenCircuit(
    cooldownMs: number,
  ): Promise<{ id: string; openUntil: number }> {
    const row = await db
      .insertInto('endpoints')
      .values({
        ...(await sealedEndpointRow(cipher, tenantId)),
        tenant_id: tenantId,
        url: `${receiverBase}/${randomUUID()}`,
        status: 'active',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    // The breaker reads Redis's clock; the test reads its own.
    const [seconds, micros] = await redis.time();
    const redisNow = Number(seconds) * 1000 + Math.floor(Number(micros) / 1000);
    const localNow = Date.now();
    await redis.hset(`cb:{${row.id}}:state`, {
      state: 'open',
      openUntil: redisNow + cooldownMs,
      level: 0,
    });
    return { id: row.id, openUntil: localNow + cooldownMs };
  }

  async function publishJob(endpointId: string): Promise<DeliveryJob> {
    const job: DeliveryJob = {
      deliveryId: randomUUID(),
      eventId: randomUUID(),
      tenantId,
      endpointId,
      eventType: 'invoice.paid',
      payload: { invoice: 'INV-42' },
    };
    // Onto the endpoint's own lane, as the dispatcher would.
    await publisher.publish(
      names.deliveriesExchange,
      lanes.routingKey(endpointId),
      encodeMessage(job),
      { messageId: job.deliveryId, correlationId: job.eventId },
    );
    return job;
  }

  /**
   * A queue that sees everything coming back into `retry.ready`: every park
   * queue and retry tier dead-letters there through the deliveries exchange.
   */
  async function spyOnRetryReady(): Promise<{
    channel: Channel;
    queue: string;
  }> {
    const channel = await conn.createChannel();
    const { queue } = await channel.assertQueue('', { exclusive: true });
    await channel.bindQueue(
      queue,
      names.deliveriesExchange,
      RETRY_READY_ROUTING_KEY,
    );
    return { channel, queue };
  }

  /**
   * How many times this delivery came back from a park as its first attempt.
   * A retry carries attempt 2, so it is not counted.
   */
  async function parkReturns(
    spy: { channel: Channel; queue: string },
    deliveryId: string,
  ): Promise<number> {
    let count = 0;
    for (;;) {
      const message = await spy.channel.get(spy.queue, { noAck: true });
      if (message === false) break;
      if (message.properties.messageId !== deliveryId) continue;
      const job = decodeMessage(message.content, deliveryRequestedSchema);
      if ((job.attemptNo ?? 1) === 1) count += 1;
    }
    await spy.channel.close();
    return count;
  }

  const recordsOf = (deliveryId: string) =>
    attempts
      .find({ delivery_id: deliveryId }, { projection: { _id: 0 } })
      .sort({ attempt_no: 1 })
      .toArray();

  it('brings a delivery on an open circuit back a few times per cooldown, not after every short park', async () => {
    const spy = await spyOnRetryReady();
    const endpoint = await addEndpointBehindOpenCircuit(COOLDOWN_MS);
    const job = await publishJob(endpoint.id);

    await eventually(() => expect(hits.has(job.deliveryId)).toBe(true));

    // Parked on the longest rung within the time left, then shorter ones:
    // 1280, 640, 40, 20 ms or so, against 100 parks of 20 ms.
    expect(await parkReturns(spy, job.deliveryId)).toBeLessThanOrEqual(10);
  });

  it('is back for the probe no later than the circuit can half-open, and uses up no attempt', async () => {
    const endpoint = await addEndpointBehindOpenCircuit(COOLDOWN_MS);
    const job = await publishJob(endpoint.id);

    await eventually(() => expect(hits.has(job.deliveryId)).toBe(true));
    const calledAt = hits.get(job.deliveryId) ?? 0;

    // Never before the circuit lets it, never more than the shortest park
    // (plus the broker's and the worker's own time) after.
    expect(calledAt).toBeGreaterThanOrEqual(endpoint.openUntil - 50);
    expect(calledAt).toBeLessThanOrEqual(
      endpoint.openUntil + RETRY_MIN_DELAY_MS + 300,
    );
    await eventually(async () => {
      expect(await recordsOf(job.deliveryId)).toEqual([
        expect.objectContaining({ attempt_no: 1, status: 'success' }),
      ]);
    });
    // The probe succeeded, so the circuit is closed.
    expect(await redis.exists(`cb:{${endpoint.id}}:state`)).toBe(0);
  });

  it('counts the attempt as failed at once, without parking, when the circuit reopens past the budget', async () => {
    const spy = await spyOnRetryReady();
    const endpoint = await addEndpointBehindOpenCircuit(60_000);
    const job = await publishJob(endpoint.id);

    await eventually(
      async () => {
        expect(await recordsOf(job.deliveryId)).toContainEqual(
          expect.objectContaining({
            attempt_no: 1,
            status: 'failure',
            error: expect.stringMatching(
              new RegExp(
                `^circuit_open: circuit reopens in \\d+ s, past the ${CIRCUIT_DEFERRAL_BUDGET_MS / 1_000} s left of the ${CIRCUIT_DEFERRAL_BUDGET_MS / 1_000} s deferral budget$`,
              ),
            ),
          }),
        );
      },
      { timeoutMs: 1_000 },
    );

    expect(await parkReturns(spy, job.deliveryId)).toBe(0);
    expect(hits.has(job.deliveryId)).toBe(false);
  });
});
