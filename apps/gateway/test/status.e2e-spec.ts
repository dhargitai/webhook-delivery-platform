import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { testDashboardSecret } from '@wdp/core/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

describe('gateway status (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    // The config module validates the environment while the module file is
    // evaluated, so the required secret must be set before the import.
    process.env.DASHBOARD_JWT_SECRET = testDashboardSecret();
    const { GatewayModule } = await import('../src/gateway.module.js');
    const moduleRef = await Test.createTestingModule({
      imports: [GatewayModule],
    }).compile();
    app = moduleRef.createNestApplication();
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
