import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { testDashboardSecret } from '@wdp/core/testing';
import { testingNamespace } from '@wdp/messaging/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

describe('gateway status (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    // The config module validates the environment while the module file is
    // evaluated, so the required settings must be there before the import.
    process.env.DASHBOARD_JWT_SECRET = testDashboardSecret();
    process.env.RABBITMQ_URL = inject('rabbitUrl');
    process.env.BROKER_NAMESPACE = testingNamespace();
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

  it('answers GET /status with 200 and an ok body, with no auth and no /v1 prefix', async () => {
    const response = await request(app.getHttpServer()).get('/status');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });
});
