import { randomUUID } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type INestApplicationContext, Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { REDIS } from '@wdp/common';
import {
  type AttemptView,
  CircuitBreaker,
  createDatabase,
  DashboardTokens,
  type Database,
  generateApiKey,
  generateEndpointSecret,
  SignatureService,
} from '@wdp/core';
import {
  createTestDatabase,
  type TestDatabase,
  testKek,
  testDashboardSecret,
} from '@wdp/core/testing';
import { deliveryId } from '@wdp/domain';
import {
  attemptRoutingKey,
  BrokerConnection,
  ConfirmPublisher,
  encodeMessage,
  topologyNames,
} from '@wdp/messaging';
import { eventually, testingNamespace } from '@wdp/messaging/testing';
import { type Kysely, sql } from 'kysely';
import { type Collection, type Document, MongoClient } from 'mongodb';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  inject,
  it,
  type MockInstance,
  vi,
} from 'vitest';

interface Received {
  headers: IncomingHttpHeaders;
  body: string;
}

// The PRD's breaker trips on 20 samples and cools down for 30 s. Here it is 10
// and 2 s, unjittered, so the circuit opens and reopens within a test, while
// the other tests' endpoints, which fail at most twice, never reach the
// minimum. The deferral budget stays above the cooldown, as the PRD's 40 s is
// above its 30 s, so a job parked on the open circuit uses up no attempt.
const BREAKER_MIN_SAMPLES = 10;
const BREAKER_COOLDOWN_MS = 2_000;
const CIRCUIT_DEFERRAL_BUDGET_MS = 3_000;
// More events than samples, so the circuit trips on first attempts alone.
const OUTAGE_EVENTS = 12;
// How often the circuit is read through its cooldown.
const COOLDOWN_POLL_MS = 100;
// How long a call the breaker allowed just before it tripped may take to land.
const IN_FLIGHT_GRACE_MS = 500;

/**
 * Phase 2's first slice, with the real apps: API -> Postgres outbox -> relay
 * -> RabbitMQ -> dispatcher -> lane queue -> worker -> a receiver that checks
 * what arrives.
 */
describe('first delivery (e2e)', () => {
  const signatures = new SignatureService();
  const namespace = testingNamespace();
  const dashboardSecret = testDashboardSecret();
  let gateway: NestExpressApplication;
  let gatewayUrl: string;
  const mongoDbName = `wdp_test_${randomUUID().replaceAll('-', '')}`;
  let mongo: MongoClient;
  let attempts: Collection<Document>;
  let testDb: TestDatabase;
  let db: Kysely<Database>;
  let api: NestExpressApplication;
  const services: INestApplicationContext[] = [];
  let receiverServer: Server;
  let receiverBase: string;
  // Everything that reaches the receiver, whichever path it was called on.
  const received: Received[] = [];
  // Requests so far per webhook id, for the path that fails before it recovers.
  const hits = new Map<string, number>();
  // The path that is down until a test brings it back, and when each request
  // to it arrived.
  let outageDown = false;
  const outageCalls: number[] = [];

  beforeAll(async () => {
    testDb = await createTestDatabase(inject('postgresAdminUrl'));
    db = createDatabase(testDb.url);
    mongo = await MongoClient.connect(inject('mongoUrl'));
    attempts = mongo.db(mongoDbName).collection('attempts');

    // A receiver on loopback. It is plain http on a private address, so it is
    // reachable only because both the API (at registration) and the worker (at
    // connect time) have its name on their allowlist.
    receiverServer = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        received.push({
          headers: { ...req.headers, 'x-path': req.url ?? '' },
          body: Buffer.concat(chunks).toString(),
        });
        if (req.url === '/recovering') {
          // Down for the first two requests of a delivery, then back up.
          const id = String(req.headers['webhook-id']);
          const count = (hits.get(id) ?? 0) + 1;
          hits.set(id, count);
          res.statusCode = count <= 2 ? 503 : 200;
        }
        if (req.url === '/outage') {
          outageCalls.push(Date.now());
          res.statusCode = outageDown ? 503 : 200;
        }
        if (req.url === '/alternating') {
          // Fails every odd-numbered request of a delivery: the first try of
          // the original, then the first try of a replay of it.
          const id = String(req.headers['webhook-id']);
          const count = (hits.get(id) ?? 0) + 1;
          hits.set(id, count);
          res.statusCode = count % 2 === 1 ? 503 : 200;
        }
        res.end('ok');
      });
    });
    await new Promise<void>((resolve) =>
      receiverServer.listen(0, '127.0.0.1', resolve),
    );
    receiverBase = `http://localhost:${(receiverServer.address() as AddressInfo).port}`;

    // Each app's config module validates the environment while its module file
    // is evaluated, so every variable must exist before the imports below.
    process.env.DATABASE_URL = testDb.url;
    process.env.REDIS_URL = inject('redisUrl');
    process.env.SECRETS_KEK_V1 = testKek();
    process.env.DASHBOARD_JWT_SECRET = dashboardSecret;
    process.env.RABBITMQ_URL = inject('rabbitUrl');
    process.env.MONGO_URL = inject('mongoUrl');
    process.env.MONGO_DB = mongoDbName;
    process.env.BROKER_NAMESPACE = namespace;
    process.env.LANE_COUNT = '4';
    process.env.RELAY_POLL_INTERVAL_MS = '20';
    process.env.SSRF_ALLOW_HOSTS = 'localhost';
    // The PRD's test settings: retry delays divided by 1000, none below 20 ms.
    process.env.TIME_SCALE = '1000';
    process.env.RETRY_MIN_DELAY_MS = '20';
    process.env.CIRCUIT_DEFERRAL_BUDGET_MS = String(CIRCUIT_DEFERRAL_BUDGET_MS);

    const { AppModule } = await import('../apps/api/src/app.module.js');
    const { configureApp } = await import('../apps/api/src/configure-app.js');
    const { RelayModule } = await import('../apps/relay/src/relay.module.js');
    const { DispatcherModule } =
      await import('../apps/dispatcher/src/dispatcher.module.js');
    const { WorkerModule } =
      await import('../apps/worker/src/worker.module.js');
    const { CIRCUIT_BREAKER } = await import('../apps/worker/src/tokens.js');
    const { GatewayModule } =
      await import('../apps/gateway/src/gateway.module.js');
    const { configureGateway } =
      await import('../apps/gateway/src/configure-gateway.js');

    const apiModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    api = apiModule.createNestApplication<NestExpressApplication>();
    configureApp(api);
    await api.init();

    for (const module of [RelayModule, DispatcherModule]) {
      const service = await Test.createTestingModule({
        imports: [module],
      }).compile();
      await service.init();
      services.push(service);
    }
    const worker = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(CIRCUIT_BREAKER)
      .useFactory({
        inject: [REDIS],
        factory: (client: ConstructorParameters<typeof CircuitBreaker>[0]) =>
          new CircuitBreaker(client, {
            minSamples: BREAKER_MIN_SAMPLES,
            baseCooldownMs: BREAKER_COOLDOWN_MS,
            jitter: 0,
          }),
      })
      .compile();
    await worker.init();
    services.push(worker);

    // Socket.IO needs a real HTTP server, so the gateway listens.
    const gatewayModule = await Test.createTestingModule({
      imports: [GatewayModule],
    }).compile();
    gateway = gatewayModule.createNestApplication<NestExpressApplication>();
    configureGateway(gateway);
    await gateway.listen(0, '127.0.0.1');
    gatewayUrl = `http://127.0.0.1:${(gateway.getHttpServer().address() as AddressInfo).port}`;
  });

  beforeEach(() => {
    received.length = 0;
  });

  afterAll(async () => {
    // Stop in the order work flows, so nothing is cut off mid-handoff.
    await api.close();
    for (const service of services) {
      await service.close();
    }
    await gateway.close();
    await new Promise<void>((resolve) => receiverServer.close(() => resolve()));
    await db.destroy();
    await testDb.drop();
    await mongo.db(mongoDbName).dropDatabase();
    await mongo.close();
  });

  async function seedTenant() {
    const tenant = await db
      .insertInto('tenants')
      .values({ name: `tenant-${randomUUID()}` })
      .returning('id')
      .executeTakeFirstOrThrow();
    const { key, prefix, hash } = generateApiKey();
    await db
      .insertInto('api_keys')
      .values({ tenant_id: tenant.id, prefix, key_hash: hash })
      .execute();
    return { tenantId: tenant.id, key };
  }

  const call = (
    method: 'post' | 'put' | 'patch',
    path: string,
    key: string,
    body: object,
    headers: Record<string, string> = {},
  ) =>
    request(api.getHttpServer())
      [method](`/v1${path}`)
      .set('Authorization', `Bearer ${key}`)
      .set(headers)
      .send(body);

  /** Registers an endpoint through the API and subscribes it. */
  async function registerEndpoint(
    key: string,
    path: string,
    eventTypes: string[],
  ): Promise<{ id: string; secret: string }> {
    const created = await call('post', '/endpoints', key, {
      url: `${receiverBase}${path}`,
    });
    expect(created.status).toBe(201);
    const subscribed = await call(
      'put',
      `/endpoints/${created.body.id}/subscriptions`,
      key,
      { event_types: eventTypes },
    );
    expect(subscribed.status).toBe(200);
    return { id: created.body.id, secret: created.body.secret };
  }

  async function postEvent(
    key: string,
    type: string,
    headers: Record<string, string> = {},
  ) {
    const res = await call(
      'post',
      '/events',
      key,
      { type, payload: { invoice: 'INV-42' } },
      headers,
    );
    expect(res.status).toBe(202);
    return res.body.event_id as string;
  }

  const to = (path: string) =>
    received.filter((r) => r.headers['x-path'] === path);

  it('delivers an accepted event to its endpoint with a valid signature', async () => {
    const { key } = await seedTenant();
    const endpoint = await registerEndpoint(key, '/in', ['invoice.paid']);

    const eventId = await postEvent(key, 'invoice.paid');

    await eventually(() => expect(to('/in')).toHaveLength(1));
    const [delivery] = to('/in') as [Received];
    expect(JSON.parse(delivery.body)).toEqual({
      id: eventId,
      type: 'invoice.paid',
      data: { invoice: 'INV-42' },
    });
    // The id a receiver deduplicates on comes from the real fan-out.
    expect(delivery.headers['webhook-id']).toBe(
      deliveryId(eventId, endpoint.id),
    );
    // Verifiable with the secret the API showed once, at registration.
    expect(
      signatures.verify(
        String(delivery.headers['webhook-signature']),
        String(delivery.headers['webhook-id']),
        Number(delivery.headers['webhook-timestamp']),
        delivery.body,
        [endpoint.secret],
        new Date(),
      ),
    ).toBe(true);
  });

  describe('secret rotation', () => {
    /** Rotates the endpoint's secret through the API; returns the new one. */
    async function rotate(key: string, id: string): Promise<string> {
      const res = await request(api.getHttpServer())
        .post(`/v1/endpoints/${id}/secret-rotations`)
        .set('Authorization', `Bearer ${key}`);
      expect(res.status).toBe(201);
      return res.body.secret as string;
    }

    /** Whether the delivery's signature header verifies with `secrets` alone. */
    const verifiesWith = (delivery: Received, secrets: string[]) =>
      signatures.verify(
        String(delivery.headers['webhook-signature']),
        String(delivery.headers['webhook-id']),
        Number(delivery.headers['webhook-timestamp']),
        delivery.body,
        secrets,
        new Date(),
      );

    const entries = (delivery: Received) =>
      String(delivery.headers['webhook-signature']).split(' ');

    it('signs with both secrets during the overlap, so either one verifies', async () => {
      const { key } = await seedTenant();
      const endpoint = await registerEndpoint(key, '/rotating', [
        'invoice.paid',
      ]);
      const next = await rotate(key, endpoint.id);

      await postEvent(key, 'invoice.paid');

      await eventually(() => expect(to('/rotating')).toHaveLength(1));
      const [delivery] = to('/rotating') as [Received];
      expect(entries(delivery)).toHaveLength(2);
      // A receiver still on the old secret and one already on the new both
      // accept it, so the new secret can be deployed without dropping any.
      expect(verifiesWith(delivery, [endpoint.secret])).toBe(true);
      expect(verifiesWith(delivery, [next])).toBe(true);
      expect(verifiesWith(delivery, [generateEndpointSecret()])).toBe(false);
    });

    it('signs with the new secret only once the overlap has ended', async () => {
      const { key } = await seedTenant();
      const endpoint = await registerEndpoint(key, '/rotated', [
        'invoice.paid',
      ]);
      const next = await rotate(key, endpoint.id);
      // The 24 h pass in the database, the clock the worker checks them by.
      await db
        .updateTable('endpoints')
        .set({
          previous_secret_expires_at: sql<Date>`now() - interval '1 second'`,
        })
        .where('id', '=', endpoint.id)
        .execute();

      await postEvent(key, 'invoice.paid');

      await eventually(() => expect(to('/rotated')).toHaveLength(1));
      const [delivery] = to('/rotated') as [Received];
      expect(entries(delivery)).toHaveLength(1);
      expect(verifiesWith(delivery, [next])).toBe(true);
      expect(verifiesWith(delivery, [endpoint.secret])).toBe(false);
    });
  });

  it('logs the attempt, so it can be found by event and endpoint', async () => {
    const { tenantId, key } = await seedTenant();
    const endpoint = await registerEndpoint(key, '/logged', ['invoice.paid']);

    const eventId = await postEvent(key, 'invoice.paid');

    await eventually(() => expect(to('/logged')).toHaveLength(1));
    await eventually(async () => {
      expect(
        await attempts.countDocuments({
          tenant_id: tenantId,
          event_id: eventId,
        }),
      ).toBe(1);
    });
    expect(
      await attempts.findOne(
        { tenant_id: tenantId, event_id: eventId },
        { projection: { _id: 0, ts: 0, latency_ms: 0 } },
      ),
    ).toEqual({
      tenant_id: tenantId,
      endpoint_id: endpoint.id,
      event_id: eventId,
      delivery_id: deliveryId(eventId, endpoint.id),
      attempt_no: 1,
      status: 'success',
      http_status: 200,
      response_snippet: 'ok',
    });
  });

  describe('live attempt feed', () => {
    const tokens = new DashboardTokens(dashboardSecret);
    const attemptsExchange = topologyNames(namespace).attemptsExchange;
    let conn: BrokerConnection;
    let probe: ConfirmPublisher;
    const sockets: Socket[] = [];
    const brokerErrors: Error[] = [];

    beforeAll(async () => {
      conn = await BrokerConnection.connect(inject('rabbitUrl'), (error) =>
        brokerErrors.push(error),
      );
      probe = new ConfirmPublisher(await conn.createConfirmChannel());
    });

    afterAll(async () => {
      for (const socket of sockets) socket.close();
      await conn.close();
      expect(brokerErrors).toEqual([]);
    });

    /** A dashboard of the tenant, recording every batch it is pushed. */
    async function dashboardOf(tenantId: string) {
      const { token } = await tokens.issue({ userId: 'user-1', tenantId });
      const socket = io(gatewayUrl, {
        transports: ['websocket'],
        reconnection: false,
        auth: { token },
      });
      sockets.push(socket);
      const batches: AttemptView[][] = [];
      socket.on('attempts', (attempts: AttemptView[]) =>
        batches.push(attempts),
      );
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', () => resolve());
        socket.once('connect_error', reject);
      });
      // The binding may follow the handshake: a mandatory publish is accepted
      // only once a queue is bound for the tenant. The gateway drops the probe.
      await eventually(() =>
        probe.publish(
          attemptsExchange,
          attemptRoutingKey(tenantId),
          encodeMessage({ probe: true }),
          { messageId: randomUUID() },
        ),
      );
      return batches;
    }

    it("pushes a delivered attempt to its tenant's dashboard, as the attempts API lists it, and to no other", async () => {
      const a = await seedTenant();
      const b = await seedTenant();
      await registerEndpoint(a.key, '/live', ['invoice.paid']);
      const seenByA = await dashboardOf(a.tenantId);
      const seenByB = await dashboardOf(b.tenantId);

      const eventId = await postEvent(a.key, 'invoice.paid');

      await eventually(() =>
        expect(
          seenByA.flat().filter((x) => x.event_id === eventId),
        ).toHaveLength(1),
      );
      const listed = await request(api.getHttpServer())
        .get(`/v1/attempts?event_id=${eventId}`)
        .set('Authorization', `Bearer ${a.key}`);
      expect(listed.status).toBe(200);
      expect(seenByA.flat()).toEqual(listed.body.data);
      expect(seenByB).toEqual([]);
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(seenByB).toEqual([]);
    });
  });

  it('delivers only to endpoints subscribed to the event type', async () => {
    const { key } = await seedTenant();
    await registerEndpoint(key, '/wanted', ['invoice.paid']);
    await registerEndpoint(key, '/other', ['card.moved']);

    await postEvent(key, 'invoice.paid');

    await eventually(() => expect(to('/wanted')).toHaveLength(1));
    // Leave time for a wrong delivery to show up.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(to('/other')).toHaveLength(0);
  });

  it('stops delivering to an endpoint once it is disabled, and resumes once it is enabled again', async () => {
    const { tenantId, key } = await seedTenant();
    const paused = await registerEndpoint(key, '/paused', ['invoice.paid']);
    await registerEndpoint(key, '/kept', ['invoice.paid']);
    const setStatus = async (status: 'active' | 'disabled') => {
      const res = await call('patch', `/endpoints/${paused.id}`, key, {
        status,
      });
      expect(res.status).toBe(200);
    };

    await setStatus('disabled');
    const whileDisabled = await postEvent(key, 'invoice.paid');

    await eventually(() => expect(to('/kept')).toHaveLength(1));
    // Leave time for a wrong delivery to show up.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(to('/paused')).toHaveLength(0);
    // Not a failed delivery either: no attempt was made at all.
    expect(
      await attempts.countDocuments({
        tenant_id: tenantId,
        event_id: whileDisabled,
        endpoint_id: paused.id,
      }),
    ).toBe(0);

    await setStatus('active');
    const afterEnabled = await postEvent(key, 'invoice.paid');

    await eventually(() => expect(to('/kept')).toHaveLength(2));
    await eventually(() => expect(to('/paused')).toHaveLength(1));
    expect(JSON.parse((to('/paused')[0] as Received).body)).toMatchObject({
      id: afterEnabled,
    });
  });

  it('retries a failing receiver until it recovers, then stops', async () => {
    const { tenantId, key } = await seedTenant();
    const endpoint = await registerEndpoint(key, '/recovering', [
      'invoice.paid',
    ]);

    const eventId = await postEvent(key, 'invoice.paid');

    await eventually(() => expect(to('/recovering')).toHaveLength(3), {
      timeoutMs: 15_000,
    });
    // Leave time for an attempt after the success to show up.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(to('/recovering')).toHaveLength(3);
    // The same id on every try, so the receiver can deduplicate.
    expect(
      new Set(to('/recovering').map((r) => r.headers['webhook-id'])),
    ).toEqual(new Set([deliveryId(eventId, endpoint.id)]));
    // Every try is in the log under its own number.
    const logged = await attempts
      .find({ tenant_id: tenantId, event_id: eventId })
      .sort({ attempt_no: 1 })
      .toArray();
    expect(logged.map((d) => [d['attempt_no'], d['status']])).toEqual([
      [1, 'failure'],
      [2, 'failure'],
      [3, 'success'],
    ]);
  });

  it('opens the circuit of a dead receiver, calls it no more until it can reopen, and delivers every event once it is back', async () => {
    const { key } = await seedTenant();
    const endpoint = await registerEndpoint(key, '/outage', ['invoice.paid']);
    const circuit = async () =>
      (
        await request(api.getHttpServer())
          .get(`/v1/endpoints/${endpoint.id}/circuit`)
          .set('Authorization', `Bearer ${key}`)
      ).body as { state: string; open_until: string | null };
    outageDown = true;

    const eventIds: string[] = [];
    for (let i = 0; i < OUTAGE_EVENTS; i++) {
      eventIds.push(await postEvent(key, 'invoice.paid'));
    }

    // Read as the dashboard reads it: through the API.
    await eventually(async () => {
      expect((await circuit()).state).toBe('open');
    });
    const seenOpenAt = Date.now();
    outageDown = false;

    // Then through the cooldown, noting when the last read that still
    // answered open was sent. Every timestamp here is this process's own, so
    // the test never compares its clock with the one in Redis's container.
    let lastOpenReadSentAt = seenOpenAt;
    for (;;) {
      const sentAt = Date.now();
      if ((await circuit()).state !== 'open') break;
      lastOpenReadSentAt = sentAt;
      await new Promise((resolve) => setTimeout(resolve, COOLDOWN_POLL_MS));
    }

    await eventually(
      async () => {
        const logged = await request(api.getHttpServer())
          .get(`/v1/attempts?endpoint_id=${endpoint.id}&limit=200`)
          .set('Authorization', `Bearer ${key}`);
        const items = logged.body.data as AttemptView[];
        const delivered = new Set(
          items.filter((a) => a.status === 'success').map((a) => a.event_id),
        );
        expect([...delivered].sort()).toEqual([...eventIds].sort());
        expect(items.some((a) => a.status === 'failure')).toBe(true);
        expect((await circuit()).state).toBe('closed');
      },
      { timeoutMs: 20_000 },
    );

    // Waiting on the open circuit used up no attempt: the cooldown is within
    // the deferral budget, so no denial was turned into a failed attempt.
    const logged = await request(api.getHttpServer())
      .get(`/v1/attempts?endpoint_id=${endpoint.id}&limit=200`)
      .set('Authorization', `Bearer ${key}`);
    expect(
      (logged.body.data as AttemptView[]).filter((a) =>
        (a.error ?? '').startsWith('circuit_open'),
      ),
    ).toEqual([]);

    // A read sent at a given moment answered open, so no call started before
    // it can have been allowed: none reached the receiver. Calls the breaker
    // allowed before it tripped may still land just after it was seen open,
    // hence the grace. Each stray call shows when it came.
    const duringCooldown = outageCalls
      .filter(
        (t) => t > seenOpenAt + IN_FLIGHT_GRACE_MS && t < lastOpenReadSentAt,
      )
      .map((t) => ({
        afterSeenOpenMs: t - seenOpenAt,
        beforeLastOpenReadMs: lastOpenReadSentAt - t,
      }));
    expect(duringCooldown).toEqual([]);
    // And calls resumed once it could reopen: the probe, then the rest.
    expect(outageCalls.some((t) => t > lastOpenReadSentAt)).toBe(true);
  });

  it('delivers once when the same Idempotency-Key is sent twice', async () => {
    const { key } = await seedTenant();
    await registerEndpoint(key, '/once', ['invoice.paid']);

    const first = await postEvent(key, 'invoice.paid', {
      'Idempotency-Key': 'demo-1',
    });
    const second = await postEvent(key, 'invoice.paid', {
      'Idempotency-Key': 'demo-1',
    });

    expect(second).toBe(first);
    await eventually(() => expect(to('/once')).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(to('/once')).toHaveLength(1);
  });
  describe('replay', () => {
    const replay = async (key: string, eventId: string, body?: object) => {
      const res = await request(api.getHttpServer())
        .post(`/v1/events/${eventId}/replays`)
        .set('Authorization', `Bearer ${key}`)
        .send(body);
      expect(res.status).toBe(202);
      return res.body.replay_id as string;
    };

    /** The tenant's attempts of an event, through the public API, oldest first. */
    async function attemptsOf(key: string, eventId: string) {
      const res = await request(api.getHttpServer())
        .get('/v1/attempts')
        .query({ event_id: eventId })
        .set('Authorization', `Bearer ${key}`);
      expect(res.status).toBe(200);
      return (
        res.body.data as {
          endpoint_id: string;
          attempt_no: number;
          status: string;
          replay_id: string | null;
        }[]
      ).toReversed();
    }

    it('delivers a replayed delivery again with its original webhook-id, and logs it as attempt 1 of the replay', async () => {
      const { key } = await seedTenant();
      const endpoint = await registerEndpoint(key, '/replayed', [
        'invoice.paid',
      ]);
      await registerEndpoint(key, '/bystander', ['invoice.paid']);
      const eventId = await postEvent(key, 'invoice.paid');
      await eventually(() => expect(to('/replayed')).toHaveLength(1));
      await eventually(() => expect(to('/bystander')).toHaveLength(1));

      const replayId = await replay(key, eventId, { endpoint_id: endpoint.id });

      await eventually(() => expect(to('/replayed')).toHaveLength(2));
      const again = to('/replayed')[1] as Received;
      expect(again.headers['webhook-id']).toBe(
        deliveryId(eventId, endpoint.id),
      );
      expect(
        signatures.verify(
          String(again.headers['webhook-signature']),
          String(again.headers['webhook-id']),
          Number(again.headers['webhook-timestamp']),
          again.body,
          [endpoint.secret],
          new Date(),
        ),
      ).toBe(true);
      await eventually(async () => {
        const logged = (await attemptsOf(key, eventId)).filter(
          (a) => a.endpoint_id === endpoint.id,
        );
        expect(logged.map((a) => [a.attempt_no, a.replay_id])).toEqual([
          [1, null],
          [1, replayId],
        ]);
      });
      // Narrowed to one endpoint: the other subscriber is not called again.
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(to('/bystander')).toHaveLength(1);
    });

    it('retries a failing replay under the replay, counting its attempts from 1', async () => {
      const { key } = await seedTenant();
      const endpoint = await registerEndpoint(key, '/alternating', [
        'invoice.paid',
      ]);
      const eventId = await postEvent(key, 'invoice.paid');
      await eventually(() => expect(to('/alternating')).toHaveLength(2), {
        timeoutMs: 15_000,
      });

      const replayId = await replay(key, eventId, { endpoint_id: endpoint.id });

      await eventually(() => expect(to('/alternating')).toHaveLength(4), {
        timeoutMs: 15_000,
      });
      await eventually(async () => {
        const logged = await attemptsOf(key, eventId);
        expect(
          logged.map((a) => [a.replay_id, a.attempt_no, a.status]),
        ).toEqual([
          [null, 1, 'failure'],
          [null, 2, 'success'],
          [replayId, 1, 'failure'],
          [replayId, 2, 'success'],
        ]);
      });
    });

    it('fans a replay of an event whose dispatch was dead-lettered out to its current subscribers', async () => {
      const { tenantId, key } = await seedTenant();
      // What a dead-lettered dispatch leaves behind: the event published by
      // the relay, and not one delivery job for it.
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
      // Subscribed only now, after the event was accepted.
      const first = await registerEndpoint(key, '/late-1', ['invoice.paid']);
      const second = await registerEndpoint(key, '/late-2', ['invoice.paid']);

      const replayId = await replay(key, eventId);

      await eventually(() => {
        expect(to('/late-1')).toHaveLength(1);
        expect(to('/late-2')).toHaveLength(1);
      });
      expect(to('/late-1')[0]?.headers['webhook-id']).toBe(
        deliveryId(eventId, first.id),
      );
      expect(to('/late-2')[0]?.headers['webhook-id']).toBe(
        deliveryId(eventId, second.id),
      );
      await eventually(async () => {
        const logged = await attemptsOf(key, eventId);
        expect(logged).toHaveLength(2);
        expect(logged.every((a) => a.replay_id === replayId)).toBe(true);
      });
    });
  });

  describe('correlation ids in logs', () => {
    let debug: MockInstance<Logger['debug']>;

    beforeEach(() => {
      debug = vi
        .spyOn(Logger.prototype, 'debug')
        .mockImplementation(() => undefined);
    });

    afterEach(() => {
      debug.mockRestore();
    });

    /** The data of every `message` line logged about this event. */
    const linesAbout = (message: string, eventId: string) =>
      debug.mock.calls
        .filter(([logged]) => logged === message)
        .map(([, data]: unknown[]) => data)
        .filter(
          (data): data is Record<string, unknown> =>
            typeof data === 'object' &&
            data !== null &&
            'event_id' in data &&
            data.event_id === eventId,
        );

    it('traces one event from ingest to its delivery by its event_id, each line naming its tenant', async () => {
      const { tenantId, key } = await seedTenant();
      const endpoint = await registerEndpoint(key, '/traced', ['invoice.paid']);

      const eventId = await postEvent(key, 'invoice.paid');

      await eventually(() =>
        expect(linesAbout('delivery attempt succeeded', eventId)).toHaveLength(
          1,
        ),
      );
      const event = { event_id: eventId, tenant_id: tenantId };
      expect(linesAbout('event accepted', eventId)).toEqual([
        { ...event, created: true },
      ]);
      expect(linesAbout('event published', eventId)).toEqual([event]);
      expect(linesAbout('event dispatched', eventId)).toEqual([
        { ...event, jobs: 1 },
      ]);
      expect(linesAbout('delivery attempt succeeded', eventId)).toEqual([
        expect.objectContaining({
          ...event,
          delivery_id: deliveryId(eventId, endpoint.id),
          attempt_no: 1,
        }),
      ]);
    });

    it('names the replay on the lines of a replayed event', async () => {
      const { tenantId, key } = await seedTenant();
      const endpoint = await registerEndpoint(key, '/traced-replay', [
        'invoice.paid',
      ]);
      const eventId = await postEvent(key, 'invoice.paid');
      await eventually(() => expect(to('/traced-replay')).toHaveLength(1));

      const res = await request(api.getHttpServer())
        .post(`/v1/events/${eventId}/replays`)
        .set('Authorization', `Bearer ${key}`)
        .send({ endpoint_id: endpoint.id });
      expect(res.status).toBe(202);
      const replayId = res.body.replay_id as string;

      const ofReplay = (message: string) =>
        linesAbout(message, eventId).filter(
          (data) => data.replay_id === replayId,
        );
      await eventually(() =>
        expect(ofReplay('delivery attempt succeeded')).toHaveLength(1),
      );
      const event = { event_id: eventId, tenant_id: tenantId };
      expect(ofReplay('event published')).toEqual([
        { ...event, replay_id: replayId },
      ]);
      expect(ofReplay('event dispatched')).toEqual([
        { ...event, replay_id: replayId, jobs: 1 },
      ]);
      expect(ofReplay('delivery attempt succeeded')).toEqual([
        expect.objectContaining({
          ...event,
          replay_id: replayId,
          delivery_id: deliveryId(eventId, endpoint.id),
          attempt_no: 1,
        }),
      ]);
    });
  });
});
