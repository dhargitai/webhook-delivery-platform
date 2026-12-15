import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type AttemptView, DashboardTokens } from '@wdp/core';
import { testDashboardSecret } from '@wdp/core/testing';
import {
  type AttemptLogged,
  attemptRoutingKey,
  BrokerConnection,
  ConfirmPublisher,
  declareAttemptFeedTopology,
  encodeMessage,
  topologyNames,
  UnroutableMessageError,
} from '@wdp/messaging';
import { eventually, testingNamespace } from '@wdp/messaging/testing';
import { io, type Socket } from 'socket.io-client';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  inject,
  it,
} from 'vitest';

/** Longer than a batching window, for "nothing else arrives". */
const QUIET_MS = 600;

function view(n: number): AttemptView {
  return {
    id: n.toString(16).padStart(24, '0'),
    endpoint_id: 'endpoint-1',
    event_id: `event-${n}`,
    delivery_id: `delivery-${n}`,
    attempt_no: 1,
    ts: '2026-12-11T12:00:00.000Z',
    status: 'success',
    http_status: 200,
    latency_ms: 5,
    response_snippet: 'ok',
    error: null,
    replay_id: null,
  };
}

describe('gateway live attempt feed (e2e, real RabbitMQ)', () => {
  const secret = testDashboardSecret();
  const tokens = new DashboardTokens(secret);
  const namespace = testingNamespace();
  const names = topologyNames(namespace);
  let app: INestApplication;
  let url: string;
  let conn: BrokerConnection;
  let publisher: ConfirmPublisher;
  const brokerErrors: Error[] = [];
  const sockets: Socket[] = [];

  beforeAll(async () => {
    conn = await BrokerConnection.connect(inject('rabbitUrl'), (error) =>
      brokerErrors.push(error),
    );
    const setup = await conn.createChannel();
    await declareAttemptFeedTopology(setup, { namespace });
    await setup.close();
    const channel = await conn.createConfirmChannel();
    publisher = new ConfirmPublisher(channel);

    // The config module validates the environment while the module file is
    // evaluated, so it must be set before the import.
    process.env.DASHBOARD_JWT_SECRET = secret;
    process.env.RABBITMQ_URL = inject('rabbitUrl');
    process.env.BROKER_NAMESPACE = namespace;
    const { GatewayModule } = await import('../src/gateway.module.js');
    const { configureGateway } = await import('../src/configure-gateway.js');
    const moduleRef = await Test.createTestingModule({
      imports: [GatewayModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureGateway(app);
    await app.listen(0);
    const { port } = app.getHttpServer().address() as AddressInfo;
    url = `http://127.0.0.1:${port}`;
  });

  afterEach(() => {
    for (const socket of sockets.splice(0)) socket.close();
  });

  afterAll(async () => {
    await app?.close();
    await conn?.close();
    expect(brokerErrors).toEqual([]);
  });

  interface Dashboard {
    socket: Socket;
    /** Every batch received, in order. */
    batches: AttemptView[][];
  }

  /** Connects a dashboard of the tenant and records what it is pushed. */
  async function dashboardOf(tenantId: string): Promise<Dashboard> {
    const { token } = await tokens.issue({ userId: 'user-1', tenantId });
    const socket = io(url, {
      transports: ['websocket'],
      reconnection: false,
      auth: { token },
    });
    sockets.push(socket);
    const batches: AttemptView[][] = [];
    socket.on('attempts', (attempts: AttemptView[]) => batches.push(attempts));
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', reject);
    });
    return { socket, batches };
  }

  /** Publishes as a worker does, under the routing key of `routedTo`. */
  async function publish(
    routedTo: string,
    message: AttemptLogged,
  ): Promise<void> {
    await publisher.publish(
      names.attemptsExchange,
      attemptRoutingKey(routedTo),
      encodeMessage(message),
      { messageId: message.attempt.id },
    );
  }

  /** Once connected, the tenant's binding is in place; it may lag the handshake. */
  async function untilBound(tenantId: string): Promise<void> {
    await eventually(() => publishProbe(tenantId));
  }

  /**
   * A mandatory publish that resolves only if a queue is bound for the
   * tenant. The probe's attempt id is never pushed: it is not valid hex, so
   * the gateway drops it.
   */
  async function publishProbe(tenantId: string): Promise<void> {
    await publisher.publish(
      names.attemptsExchange,
      attemptRoutingKey(tenantId),
      encodeMessage({ probe: true }),
      { messageId: `probe-${Date.now()}-${Math.random()}` },
    );
  }

  it('pushes each tenant only its own attempts', async () => {
    const a = await dashboardOf('tenant-a');
    const b = await dashboardOf('tenant-b');
    await untilBound('tenant-a');
    await untilBound('tenant-b');

    await publish('tenant-a', { tenantId: 'tenant-a', attempt: view(1) });
    await publish('tenant-b', { tenantId: 'tenant-b', attempt: view(2) });

    await eventually(() => {
      expect(a.batches).toEqual([[view(1)]]);
      expect(b.batches).toEqual([[view(2)]]);
    });
    await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
    expect(a.batches).toEqual([[view(1)]]);
    expect(b.batches).toEqual([[view(2)]]);
  });

  it('pushes the attempts of one window as one batch', async () => {
    const a = await dashboardOf('tenant-c');
    await untilBound('tenant-c');

    await publish('tenant-c', { tenantId: 'tenant-c', attempt: view(3) });
    await publish('tenant-c', { tenantId: 'tenant-c', attempt: view(4) });

    await eventually(() => expect(a.batches).toEqual([[view(3), view(4)]]));
  });

  it('never pushes a message whose tenant is not the one it was routed to', async () => {
    const d = await dashboardOf('tenant-d');
    const e = await dashboardOf('tenant-e');
    await untilBound('tenant-d');
    await untilBound('tenant-e');

    await publish('tenant-d', { tenantId: 'tenant-e', attempt: view(5) });
    // A good one after it, so the wait below has something to end on.
    await publish('tenant-d', { tenantId: 'tenant-d', attempt: view(6) });

    await eventually(() => expect(d.batches).toEqual([[view(6)]]));
    await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
    expect(d.batches).toEqual([[view(6)]]);
    expect(e.batches).toEqual([]);
  });

  it("stops receiving a tenant's attempts once its last dashboard leaves", async () => {
    const f = await dashboardOf('tenant-f');
    await dashboardOf('tenant-g');
    await untilBound('tenant-f');
    await untilBound('tenant-g');

    f.socket.close();

    await eventually(async () => {
      await expect(publishProbe('tenant-f')).rejects.toBeInstanceOf(
        UnroutableMessageError,
      );
    });
    await expect(publishProbe('tenant-g')).resolves.toBeUndefined();
  });
});
