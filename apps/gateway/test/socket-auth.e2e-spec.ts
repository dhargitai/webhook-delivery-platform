import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DashboardTokens } from '@wdp/core';
import { testDashboardSecret } from '@wdp/core/testing';
import { testingNamespace } from '@wdp/messaging/testing';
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
import type { DashboardGateway } from '../src/dashboard.gateway.js';

describe('gateway socket handshake (e2e)', () => {
  const secret = testDashboardSecret();
  const tokens = new DashboardTokens(secret);
  let app: INestApplication;
  let gateway: DashboardGateway;
  let url: string;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    // The config module validates the environment while the module file is
    // evaluated, so the secret must be set before the import.
    process.env.DASHBOARD_JWT_SECRET = secret;
    process.env.RABBITMQ_URL = inject('rabbitUrl');
    process.env.BROKER_NAMESPACE = testingNamespace();
    const { GatewayModule } = await import('../src/gateway.module.js');
    const { configureGateway } = await import('../src/configure-gateway.js');
    const { DashboardGateway } = await import('../src/dashboard.gateway.js');
    const moduleRef = await Test.createTestingModule({
      imports: [GatewayModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureGateway(app);
    await app.listen(0);
    gateway = app.get(DashboardGateway);
    const { port } = app.getHttpServer().address() as AddressInfo;
    url = `http://127.0.0.1:${port}`;
  });

  afterEach(() => {
    for (const socket of sockets.splice(0)) socket.close();
  });

  afterAll(async () => {
    await app?.close();
  });

  /** Opens a socket and resolves with it once connected, or with the refusal. */
  function connect(
    options: {
      auth?: Record<string, unknown>;
      query?: Record<string, string>;
    } = {},
  ): Promise<{ socket: Socket; error: Error | null }> {
    const socket = io(url, {
      transports: ['websocket'],
      reconnection: false,
      ...options,
    });
    sockets.push(socket);
    return new Promise((resolve) => {
      socket.once('connect', () => resolve({ socket, error: null }));
      socket.once('connect_error', (error) => resolve({ socket, error }));
    });
  }

  const tokenFor = async (tenantId: string, now?: Date) =>
    (await tokens.issue({ userId: 'user-1', tenantId }, now)).token;

  /** The ids of the sockets in a tenant's room, as the server sees them. */
  async function roomOf(tenantId: string): Promise<string[]> {
    const members = await gateway.server
      .in(`tenant:${tenantId}`)
      .fetchSockets();
    return members.map((member) => member.id);
  }

  it.each([
    { name: 'without a token', auth: async () => ({}) },
    { name: 'with garbage', auth: async () => ({ token: 'not-a-token' }) },
    {
      name: 'with a token signed by another secret',
      auth: async () => ({
        token: (
          await new DashboardTokens(
            'another-secret-that-is-32-chars-long',
          ).issue({ userId: 'user-1', tenantId: 'tenant-a' })
        ).token,
      }),
    },
    {
      name: 'with an expired token',
      auth: async () => ({
        token: await tokenFor('tenant-a', new Date(Date.now() - 2 * 3600_000)),
      }),
    },
  ])('refuses a handshake $name', async ({ auth }) => {
    const { socket, error } = await connect({ auth: await auth() });

    expect(error?.message).toBe('unauthorized');
    expect(socket.connected).toBe(false);
  });

  it("puts a connection with a valid token in its tenant's room", async () => {
    const { socket, error } = await connect({
      auth: { token: await tokenFor('tenant-a') },
    });

    expect(error).toBeNull();
    expect(await roomOf('tenant-a')).toContain(socket.id);
  });

  it('takes the tenant from the token, never from what the client sends', async () => {
    const { socket, error } = await connect({
      auth: { token: await tokenFor('tenant-a'), tenantId: 'tenant-b' },
      query: { tenant: 'tenant-b', tenantId: 'tenant-b' },
    });

    expect(error).toBeNull();
    expect(await roomOf('tenant-a')).toContain(socket.id);
    expect(await roomOf('tenant-b')).not.toContain(socket.id);
  });
});
