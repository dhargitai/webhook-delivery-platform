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
  DELIVERY_EXHAUSTED,
  declareTopology,
  encodeMessage,
  FAILURE_KIND_HEADER,
  FAILURE_REASON_HEADER,
  topologyNames,
  type TopologyNames,
} from '@wdp/messaging';
import { eventually, testingNamespace } from '@wdp/messaging/testing';
import { Redis } from 'ioredis';
import type { Kysely } from 'kysely';
import { type Collection, type Document, MongoClient } from 'mongodb';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

// The worker opens endpoint secrets with this key; the spec seals them with it.
const KEK = testKek();
const cipher = testCipher(KEK);

const LANES = 4;

// The PRD's test settings: a parked job comes back within 20 ms.
const TIME_SCALE = 1000;
const RETRY_MIN_DELAY_MS = 20;

// A fraction of a second instead of the production 40 s. A circuit that stays
// open for an hour reopens far past it, so the attempt fails without a park.
const CIRCUIT_DEFERRAL_BUDGET_MS = 100;
const REASON = expect.stringMatching(
  new RegExp(
    `^circuit_open: circuit reopens in \\d+ s, past the ${CIRCUIT_DEFERRAL_BUDGET_MS / 1_000} s left of the ${CIRCUIT_DEFERRAL_BUDGET_MS / 1_000} s deferral budget$`,
  ),
);

describe('circuit deferrals in the worker (real Postgres, RabbitMQ, MongoDB and Redis)', () => {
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
  // Every request the receiver got, by webhook id. A gate that let a call
  // through on an open circuit would show here.
  const hits: string[] = [];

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
      hits.push(String(req.headers['webhook-id']));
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
   * An endpoint whose circuit is open and stays open for the whole test, like
   * that of an endpoint that never answers: its cooldown ends in an hour, so
   * no probe is ever elected and every call is denied.
   */
  async function addEndpointBehindOpenCircuit(): Promise<string> {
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
    const [seconds] = await redis.time();
    await redis.hset(`cb:{${row.id}}:state`, {
      state: 'open',
      openUntil: Number(seconds) * 1000 + 3_600_000,
      level: 0,
    });
    return row.id;
  }

  async function publishJob(
    endpointId: string,
    attemptNo?: number,
  ): Promise<DeliveryJob> {
    const job: DeliveryJob = {
      deliveryId: randomUUID(),
      eventId: randomUUID(),
      tenantId,
      endpointId,
      eventType: 'invoice.paid',
      payload: { invoice: 'INV-42' },
      ...(attemptNo === undefined ? {} : { attemptNo }),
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

  /** Takes this delivery's dead letters off the DLQ, leaving no others behind. */
  async function deadLettered(messageId: string) {
    const channel = await conn.createChannel();
    const found = [];
    for (;;) {
      const message = await channel.get(names.deadLetterQueue, {
        noAck: true,
      });
      if (message === false) break;
      if (message.properties.messageId === messageId) found.push(message);
    }
    await channel.close();
    return found;
  }

  const recordsOf = (deliveryId: string) =>
    attempts
      .find({ delivery_id: deliveryId }, { projection: { _id: 0 } })
      .sort({ attempt_no: 1 })
      .toArray();

  it('dead-letters a last attempt whose circuit stays open, with the reason, instead of parking it forever', async () => {
    const endpointId = await addEndpointBehindOpenCircuit();
    const job = await publishJob(endpointId, 8);

    const dead: Awaited<ReturnType<typeof deadLettered>> = [];
    await eventually(async () => {
      dead.push(...(await deadLettered(job.deliveryId)));
      expect(dead).toHaveLength(1);
    });
    expect(dead[0]?.properties.headers).toMatchObject({
      [FAILURE_KIND_HEADER]: DELIVERY_EXHAUSTED,
      [FAILURE_REASON_HEADER]: REASON,
    });

    // The attempt the circuit outlasted is in the log, with no HTTP
    // answer, and the endpoint was never called.
    expect(await recordsOf(job.deliveryId)).toEqual([
      expect.objectContaining({
        attempt_no: 8,
        status: 'failure',
        latency_ms: 0,
        error: REASON,
      }),
    ]);
    expect((await recordsOf(job.deliveryId))[0]).not.toHaveProperty(
      'http_status',
    );
    expect(hits).not.toContain(job.deliveryId);
  });

  it('never brings a first attempt on an open circuit back to its fresh lane, where it would hold up other endpoints', async () => {
    const endpointId = await addEndpointBehindOpenCircuit();
    const job = await publishJob(endpointId);
    // Bound only after the job's own publish, so the spy sees nothing but a
    // return to the lane: a park on the lane dead-letters through the
    // deliveries exchange with the lane's routing key.
    const channel = await conn.createChannel();
    const { queue: spy } = await channel.assertQueue('', { exclusive: true });
    await channel.bindQueue(
      spy,
      names.deliveriesExchange,
      lanes.routingKey(endpointId),
    );

    // Counted as failed once the circuit outlasts its budget.
    await eventually(async () => {
      expect(await recordsOf(job.deliveryId)).toContainEqual(
        expect.objectContaining({ attempt_no: 1, error: REASON }),
      );
    });

    const returned = [];
    for (;;) {
      const message = await channel.get(spy, { noAck: true });
      if (message === false) break;
      if (message.properties.messageId === job.deliveryId) {
        returned.push(message);
      }
    }
    await channel.close();
    expect(returned).toEqual([]);
  });

  it('counts a first attempt whose circuit outlasts its budget, then gives its retry a fresh budget', async () => {
    const endpointId = await addEndpointBehindOpenCircuit();
    const job = await publishJob(endpointId);

    await eventually(async () => {
      const records = await recordsOf(job.deliveryId);
      expect(records.slice(0, 2)).toEqual([
        expect.objectContaining({ attempt_no: 1, error: REASON }),
        expect.objectContaining({ attempt_no: 2, error: REASON }),
      ]);
    });
    expect(hits).not.toContain(job.deliveryId);
  });
});
