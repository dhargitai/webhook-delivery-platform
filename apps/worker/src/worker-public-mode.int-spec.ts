import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test, type TestingModule } from '@nestjs/testing';
import { createDatabase, type Database, type DeliveryJob } from '@wdp/core';
import {
  createTestDatabase,
  type TestDatabase,
  sealedEndpointRow,
  testCipher,
  testKek,
} from '@wdp/core/testing';
import { laneRoutingKey } from '@wdp/domain';
import {
  BrokerConnection,
  ConfirmPublisher,
  declareTopology,
  encodeMessage,
  topologyNames,
} from '@wdp/messaging';
import { eventually, testingNamespace } from '@wdp/messaging/testing';
import type { Kysely } from 'kysely';
import { type Collection, type Document, MongoClient } from 'mongodb';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

// The worker opens endpoint secrets with this key; the spec seals them with it.
const KEK = testKek();
const cipher = testCipher(KEK);

const LANES = 4;

// Its own spec file: the worker's config is read once per module graph, and
// this worker runs in public mode, where the allowlist is the only hosts it
// may call.
describe('a worker with SSRF_ALLOW_HOSTS_ONLY (real Postgres, RabbitMQ and MongoDB)', () => {
  const namespace = testingNamespace();
  const names = topologyNames(namespace);
  const mongoDbName = `wdp_test_${randomUUID().replaceAll('-', '')}`;
  let mongo: MongoClient;
  let attempts: Collection<Document>;
  let testDb: TestDatabase;
  let db: Kysely<Database>;
  let conn: BrokerConnection;
  let publisher: ConfirmPublisher;
  let worker: TestingModule;
  let receiverServer: Server;
  let receiverUrl: string;
  const received: string[] = [];

  beforeAll(async () => {
    testDb = await createTestDatabase(inject('postgresAdminUrl'));
    db = createDatabase(testDb.url);
    mongo = await MongoClient.connect(inject('mongoUrl'));
    attempts = mongo.db(mongoDbName).collection('attempts');
    conn = await BrokerConnection.connect(inject('rabbitUrl'), () => undefined);
    const setup = await conn.createChannel();
    await declareTopology(setup, { laneCount: LANES, namespace });
    await setup.close();
    publisher = new ConfirmPublisher(await conn.createConfirmChannel());

    receiverServer = createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        received.push(String(req.headers['webhook-id']));
        res.end('ok');
      });
    });
    await new Promise<void>((resolve) =>
      receiverServer.listen(0, '127.0.0.1', resolve),
    );
    const { port } = receiverServer.address() as AddressInfo;
    receiverUrl = `http://localhost:${port}/hook`;

    process.env.DATABASE_URL = testDb.url;
    process.env.RABBITMQ_URL = inject('rabbitUrl');
    process.env.MONGO_URL = inject('mongoUrl');
    process.env.REDIS_URL = inject('redisUrl');
    process.env.MONGO_DB = mongoDbName;
    process.env.BROKER_NAMESPACE = namespace;
    process.env.LANE_COUNT = String(LANES);
    process.env.SSRF_ALLOW_HOSTS = 'localhost';
    process.env.SSRF_ALLOW_HOSTS_ONLY = 'true';
    process.env.SECRETS_KEK_V1 = KEK;
    process.env.TIME_SCALE = '1000';
    process.env.RETRY_MIN_DELAY_MS = '20';
    const { WorkerModule } = await import('./worker.module.js');
    worker = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    await worker.init();
  });

  afterAll(async () => {
    await worker.close();
    await new Promise<void>((resolve) => receiverServer.close(() => resolve()));
    await conn.close();
    await db.destroy();
    await testDb.drop();
    await mongo.db(mongoDbName).dropDatabase();
    await mongo.close();
  });

  async function jobTo(url: string): Promise<DeliveryJob> {
    const tenant = await db
      .insertInto('tenants')
      .values({ name: `tenant-${randomUUID()}` })
      .returning('id')
      .executeTakeFirstOrThrow();
    const endpoint = await db
      .insertInto('endpoints')
      .values({
        ...(await sealedEndpointRow(cipher, tenant.id)),
        tenant_id: tenant.id,
        url,
        status: 'active',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const job: DeliveryJob = {
      deliveryId: randomUUID(),
      eventId: randomUUID(),
      tenantId: tenant.id,
      endpointId: endpoint.id,
      eventType: 'invoice.paid',
      payload: { invoice: 'INV-42' },
    };
    await publisher.publish(
      names.deliveriesExchange,
      laneRoutingKey(0),
      encodeMessage(job),
      { messageId: job.deliveryId, correlationId: job.eventId },
    );
    return job;
  }

  const firstAttempt = (deliveryId: string) =>
    attempts.findOne({ delivery_id: deliveryId, attempt_no: 1 });

  it('still delivers to a listed host', async () => {
    const job = await jobTo(receiverUrl);

    await eventually(() => expect(received).toContain(job.deliveryId));
  });

  it('refuses any other host without calling it, and logs why', async () => {
    // `.invalid` never resolves, so without the rule this would be logged as
    // a network error: the refusal has to come before any DNS lookup.
    const job = await jobTo('https://receiver.invalid/hook');

    await eventually(async () => {
      expect(await firstAttempt(job.deliveryId)).toMatchObject({
        status: 'failure',
        error: 'ssrf_blocked: only localhost can receive webhooks here',
      });
    });
    expect(received).not.toContain(job.deliveryId);
  });
});
