import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { testDashboardSecret } from '@wdp/core/testing';
import { testingNamespace } from '@wdp/messaging/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

/**
 * A WebSocket is not subject to CORS, but Socket.IO opens with HTTP
 * long-polling by default, which is. The browser enforces it; the gateway only
 * answers with the header that lets the dashboard's origin through.
 */
describe('Socket.IO CORS for the dashboard (e2e)', () => {
  // Not the default, so the setting is shown to be read.
  const dashboard = 'https://dashboard.test';
  let app: INestApplication;

  beforeAll(async () => {
    // The config module validates the environment while the module file is
    // evaluated, so the settings must be there before the import.
    process.env.DASHBOARD_JWT_SECRET = testDashboardSecret();
    process.env.RABBITMQ_URL = inject('rabbitUrl');
    process.env.BROKER_NAMESPACE = testingNamespace();
    process.env.DASHBOARD_ORIGIN = dashboard;
    const { GatewayModule } = await import('../src/gateway.module.js');
    const { configureGateway } = await import('../src/configure-gateway.js');
    const moduleRef = await Test.createTestingModule({
      imports: [GatewayModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureGateway(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  /** The opening long-polling request of a Socket.IO client. */
  const handshake = (origin: string) =>
    request(app.getHttpServer())
      .get('/socket.io/')
      .query({ EIO: '4', transport: 'polling' })
      .set('Origin', origin);

  it("lets the dashboard's origin open a long-polling connection", async () => {
    const res = await handshake(dashboard);

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe(dashboard);
  });

  it('gives another origin no CORS header', async () => {
    const res = await handshake('https://evil.test');

    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
