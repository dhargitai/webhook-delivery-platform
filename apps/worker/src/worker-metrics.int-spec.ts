import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  CircuitBreaker,
  createDatabase,
  type Database,
  type DeliveryJob,
  generateEndpointSecret,
  UuidV7EventIdGenerator,
} from '@wdp/core';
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
import { Redis } from 'ioredis';
import type { Kysely } from 'kysely';
import { MongoClient } from 'mongodb';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

const KEK = testKek();
const cipher = testCipher(KEK);
const LANES = 2;

describe('worker metrics (real Postgres, RabbitMQ, MongoDB and Redis)', () => {
  const namespace = testingNamespace();
  const names = topologyNames(namespace);
  const mongoDbName = `wdp_test_${randomUUID().replaceAll('-', '')}`;
  // The open-circuit gauge counts every circuit in its Redis database, so the
  // worker gets a database no other spec writes to.
  const redisUrl = new URL('/15', inject('redisUrl')).href;

  let testDb: TestDatabase;
  let db: Kysely<Database>;
  let mongo: MongoClient;
  let redis: Redis;
  let conn: BrokerConnection;
  let app: INestApplication;
  let receiver: Server;
  let scrape: string;

  beforeAll(async () => {
    testDb = await createTestDatabase(inject('postgresAdminUrl'));
    db = createDatabase(testDb.url);
    mongo = await MongoClient.connect(inject('mongoUrl'));
    redis = new Redis(redisUrl);
    await redis.flushdb();
    conn = await BrokerConnection.connect(inject('rabbitUrl'), () => undefined);
    const setup = await conn.createChannel();
    await declareTopology(setup, { laneCount: LANES, namespace });
    await setup.close();

    receiver = createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        res.statusCode = req.url?.startsWith('/fail') ? 503 : 200;
        res.end('ok');
      });
    });
    await new Promise<void>((resolve) =>
      receiver.listen(0, '127.0.0.1', resolve),
    );
    const port = (receiver.address() as AddressInfo).port;

    const tenantId = (
      await db
        .insertInto('tenants')
        .values({ name: 'worker-metrics-tests' })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    const addEndpoint = async (path: string) =>
      (
        await db
          .insertInto('endpoints')
          .values({
            ...(await sealedEndpointRow(
              cipher,
              tenantId,
              generateEndpointSecret(),
            )),
            tenant_id: tenantId,
            url: `http://localhost:${port}${path}`,
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    const healthy = await addEndpoint('/hook');
    const failing = await addEndpoint('/fail');

    // Two events still waiting for the relay.
    const ids = new UuidV7EventIdGenerator();
    for (let i = 0; i < 2; i++) {
      await db
        .insertInto('events')
        .values({
          event_id: ids.next(),
          tenant_id: tenantId,
          idempotency_key: null,
          request_hash: 'hash',
          event_type: 'invoice.paid',
          payload: JSON.stringify({ n: i }),
          created_at: new Date(),
          published_at: null,
        })
        .execute();
    }

    // One endpoint, elsewhere, whose circuit is open.
    const breaker = new CircuitBreaker(redis);
    const tripped = randomUUID();
    for (let i = 0; i < 20; i++) await breaker.record(tripped, 'failure');

    process.env.DATABASE_URL = testDb.url;
    process.env.RABBITMQ_URL = inject('rabbitUrl');
    process.env.MONGO_URL = inject('mongoUrl');
    process.env.REDIS_URL = redisUrl;
    process.env.MONGO_DB = mongoDbName;
    process.env.BROKER_NAMESPACE = namespace;
    process.env.LANE_COUNT = String(LANES);
    process.env.SSRF_ALLOW_HOSTS = 'localhost';
    process.env.SECRETS_KEK_V1 = KEK;
    process.env.TIME_SCALE = '1000';
    process.env.RETRY_MIN_DELAY_MS = '20';
    const { WorkerModule } = await import('./worker.module.js');
    const moduleRef = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();

    const publisher = new ConfirmPublisher(await conn.createConfirmChannel());
    for (const endpointId of [healthy, failing]) {
      const job: DeliveryJob = {
        deliveryId: randomUUID(),
        eventId: ids.next(),
        tenantId,
        endpointId,
        eventType: 'invoice.paid',
        payload: { invoice: 'INV-42' },
      };
      await publisher.publish(
        names.deliveriesExchange,
        laneRoutingKey(0),
        encodeMessage(job),
        { messageId: job.deliveryId, correlationId: job.eventId },
      );
    }
    const attempts = mongo.db(mongoDbName).collection('attempts');
    await eventually(async () => {
      expect(await attempts.countDocuments({ attempt_no: 1 })).toBe(2);
    });
  });

  afterAll(async () => {
    await app?.close();
    await new Promise<void>((resolve) => receiver.close(() => resolve()));
    await conn.close();
    await redis.flushdb();
    await redis.quit();
    await db.destroy();
    await testDb.drop();
    await mongo.db(mongoDbName).dropDatabase();
    await mongo.close();
  });

  /** The value of one series in the scrape, or undefined when it is absent. */
  const value = (series: string): number | undefined => {
    const line = scrape.split('\n').find((l) => l.startsWith(`${series} `));
    return line === undefined ? undefined : Number(line.split(' ')[1]);
  };

  it('serves the metrics in the Prometheus text format, with no auth', async () => {
    const response = await request(app.getHttpServer()).get('/metrics');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('text/plain');
    scrape = response.text;
  });

  it('counts the logged attempts by outcome and times them', () => {
    expect(value('wdp_delivery_attempts_total{outcome="success"}')).toBe(1);
    // The failing job keeps being retried at this time scale.
    expect(
      value('wdp_delivery_attempts_total{outcome="http_error"}'),
    ).toBeGreaterThanOrEqual(1);
    expect(value('wdp_delivery_latency_seconds_count')).toBeGreaterThanOrEqual(
      2,
    );
    // Only the two first attempts; retries are not first attempts.
    expect(value('wdp_first_attempt_latency_seconds_count')).toBe(2);
  });

  it('reads the gauges from Postgres, RabbitMQ and Redis', () => {
    expect(value('wdp_outbox_unpublished')).toBe(2);
    expect(value('wdp_breaker_open_endpoints')).toBe(1);
    for (const queue of [
      names.dispatchQueue,
      names.laneQueue(0),
      names.laneQueue(1),
      names.retryReadyQueue,
      names.deadLetterQueue,
    ]) {
      expect(value(`wdp_queue_depth{queue="${queue}"}`)).toBeTypeOf('number');
    }
  });
});
