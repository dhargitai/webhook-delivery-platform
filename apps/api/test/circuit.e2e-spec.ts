import { CircuitBreaker } from '@wdp/core';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { startTestApp, type TestApp } from './support/test-app.js';

const PROBLEM_JSON = /^application\/problem\+json/;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('endpoint circuit status (e2e)', () => {
  let t: TestApp;
  let redis: Redis;
  // Stands in for the workers: it writes the state the API reads. One
  // failure trips it, and its cooldown is short enough to wait out.
  let workers: CircuitBreaker;

  beforeAll(async () => {
    t = await startTestApp();
    redis = new Redis(inject('redisUrl'));
    workers = new CircuitBreaker(
      redis,
      { minSamples: 1, baseCooldownMs: 300 },
      () => 0.5,
    );
  });

  afterAll(async () => {
    await redis.quit();
    await t.close();
  });

  const circuit = (id: string, key: string | null) => {
    const req = request(t.app.getHttpServer()).get(
      `/v1/endpoints/${id}/circuit`,
    );
    return key === null ? req : req.set('Authorization', `Bearer ${key}`);
  };

  const createEndpoint = async (key: string) => {
    const res = await request(t.app.getHttpServer())
      .post('/v1/endpoints')
      .set('Authorization', `Bearer ${key}`)
      .send({ url: 'https://hooks.acme.test/in' });
    expect(res.status).toBe(201);
    return (res.body as { id: string }).id;
  };

  it('reports a circuit nothing has tripped as closed', async () => {
    const { key } = await t.seedTenant();
    const id = await createEndpoint(key);

    const res = await circuit(id, key);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ state: 'closed', level: 0, open_until: null });
  });

  it('reports a tripped circuit as open, matching its state in Redis', async () => {
    const { key } = await t.seedTenant();
    const id = await createEndpoint(key);
    await workers.record(id, 'failure');

    const res = await circuit(id, key);

    const stored = await redis.hgetall(`cb:{${id}}:state`);
    expect(stored).toMatchObject({ state: 'open', level: '0' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      state: 'open',
      level: 0,
      open_until: new Date(Number(stored.openUntil)).toISOString(),
    });
  });

  it('reports half-open once the cooldown has passed, before any delivery probes', async () => {
    const { key } = await t.seedTenant();
    const id = await createEndpoint(key);
    await workers.record(id, 'failure');
    await sleep(400);

    const res = await circuit(id, key);

    expect(res.body).toMatchObject({ state: 'half_open', level: 0 });
    expect(await redis.hget(`cb:{${id}}:state`, 'state')).toBe('open');
  });

  it('answers 400 for an id that is not a UUID and 401 without an API key', async () => {
    const { key } = await t.seedTenant();
    const id = await createEndpoint(key);

    const malformed = await circuit('not-a-uuid', key);
    const anonymous = await circuit(id, null);

    expect(malformed.status).toBe(400);
    expect(malformed.headers['content-type']).toMatch(PROBLEM_JSON);
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers['content-type']).toMatch(PROBLEM_JSON);
  });
});
