import { describe, expect, it } from 'vitest';
import { envSchema } from './env.schema.js';

// 32 bytes, 0x00..0x1f.
const KEK = Buffer.from(Array.from({ length: 32 }, (_, i) => i));

const required = {
  SECRETS_KEK_V1: KEK.toString('base64'),
  DATABASE_URL: 'postgres://u:p@localhost/db',
  RABBITMQ_URL: 'amqp://localhost',
  MONGO_URL: 'mongodb://localhost:27017',
  REDIS_URL: 'redis://localhost:6379',
};

describe('worker env schema', () => {
  it('applies the defaults: the port Compose maps, the PRD prefetches, real-time retries, no allowed hosts', () => {
    expect(envSchema.parse(required)).toEqual({
      ...required,
      SECRETS_KEK_V1: KEK,
      PORT: 3001,
      MONGO_DB: 'wdp',
      BROKER_NAMESPACE: 'wdp',
      LANE_COUNT: 4,
      WORKER_PREFETCH: 40,
      WORKER_RETRY_PREFETCH: 5,
      TIME_SCALE: 1,
      RETRY_MIN_DELAY_MS: 0,
      CIRCUIT_DEFERRAL_BUDGET_MS: 40_000,
      SSRF_ALLOW_HOSTS: [],
      SSRF_ALLOW_HOSTS_ONLY: false,
    });
  });

  it('reads numbers from their string form', () => {
    const env = envSchema.parse({
      ...required,
      PORT: '4100',
      LANE_COUNT: '16',
      WORKER_PREFETCH: '50',
      WORKER_RETRY_PREFETCH: '8',
      TIME_SCALE: '30',
      RETRY_MIN_DELAY_MS: '500',
      CIRCUIT_DEFERRAL_BUDGET_MS: '100',
    });

    expect(env.PORT).toBe(4100);
    expect(env.LANE_COUNT).toBe(16);
    expect(env.WORKER_PREFETCH).toBe(50);
    expect(env.WORKER_RETRY_PREFETCH).toBe(8);
    expect(env.TIME_SCALE).toBe(30);
    expect(env.RETRY_MIN_DELAY_MS).toBe(500);
    expect(env.CIRCUIT_DEFERRAL_BUDGET_MS).toBe(100);
  });

  it('accepts a fractional time scale, which slows retries down', () => {
    expect(envSchema.parse({ ...required, TIME_SCALE: '0.5' }).TIME_SCALE).toBe(
      0.5,
    );
  });

  it.each([
    'DATABASE_URL',
    'RABBITMQ_URL',
    'MONGO_URL',
    'REDIS_URL',
    'SECRETS_KEK_V1',
  ] as const)('requires %s', (name) => {
    const { [name]: _removed, ...rest } = required;

    expect(envSchema.safeParse(rest).success).toBe(false);
  });

  it.each([
    { name: 'a port of 0', env: { PORT: '0' } },
    { name: 'a negative port', env: { PORT: '-1' } },
    { name: 'a fractional port', env: { PORT: '30.5' } },
    { name: 'a non-numeric port', env: { PORT: 'http' } },
    { name: 'a lane count of 0', env: { LANE_COUNT: '0' } },
    { name: 'a fractional lane count', env: { LANE_COUNT: '2.5' } },
    { name: 'a non-numeric lane count', env: { LANE_COUNT: 'many' } },
    { name: 'a prefetch of 0', env: { WORKER_PREFETCH: '0' } },
    { name: 'a negative prefetch', env: { WORKER_PREFETCH: '-3' } },
    { name: 'a fractional prefetch', env: { WORKER_PREFETCH: '1.5' } },
    { name: 'a retry prefetch of 0', env: { WORKER_RETRY_PREFETCH: '0' } },
    {
      name: 'a fractional retry prefetch',
      env: { WORKER_RETRY_PREFETCH: '2.5' },
    },
    { name: 'a time scale of 0', env: { TIME_SCALE: '0' } },
    { name: 'a negative time scale', env: { TIME_SCALE: '-30' } },
    { name: 'an infinite time scale', env: { TIME_SCALE: 'Infinity' } },
    { name: 'a non-numeric time scale', env: { TIME_SCALE: 'fast' } },
    { name: 'a negative retry floor', env: { RETRY_MIN_DELAY_MS: '-1' } },
    { name: 'a fractional retry floor', env: { RETRY_MIN_DELAY_MS: '0.5' } },
    {
      name: 'a circuit deferral budget of 0',
      env: { CIRCUIT_DEFERRAL_BUDGET_MS: '0' },
    },
    {
      name: 'a negative circuit deferral budget',
      env: { CIRCUIT_DEFERRAL_BUDGET_MS: '-5' },
    },
    {
      name: 'a fractional circuit deferral budget',
      env: { CIRCUIT_DEFERRAL_BUDGET_MS: '1.5' },
    },
    {
      name: 'a non-numeric circuit deferral budget',
      env: { CIRCUIT_DEFERRAL_BUDGET_MS: 'abc' },
    },
    {
      name: 'a KEK that is not 32 bytes',
      env: { SECRETS_KEK_V1: Buffer.alloc(16).toString('base64') },
    },
    { name: 'a KEK that is not base64', env: { SECRETS_KEK_V1: 'not-a-key' } },
  ])('rejects $name', ({ env }) => {
    expect(envSchema.safeParse({ ...required, ...env }).success).toBe(false);
  });

  it('rejects a prefetch at the per-endpoint concurrency cap, which lets one hanging endpoint fill its lane', () => {
    const result = envSchema.safeParse({ ...required, WORKER_PREFETCH: '20' });

    expect(result.success).toBe(false);
    expect(result.error?.issues).toEqual([
      expect.objectContaining({
        path: ['WORKER_PREFETCH'],
        message: expect.stringContaining('concurrency cap (20)'),
      }),
    ]);
  });

  it('accepts a prefetch just above the per-endpoint concurrency cap', () => {
    expect(
      envSchema.parse({ ...required, WORKER_PREFETCH: '21' }).WORKER_PREFETCH,
    ).toBe(21);
  });

  it('rejects an empty broker namespace, which would prefix every queue with nothing', () => {
    expect(
      envSchema.safeParse({ ...required, BROKER_NAMESPACE: '' }).success,
    ).toBe(false);
  });

  it('rejects an empty Mongo database name, which would log into no database', () => {
    expect(envSchema.safeParse({ ...required, MONGO_DB: '' }).success).toBe(
      false,
    );
  });

  describe('SSRF_ALLOW_HOSTS', () => {
    const parse = (value: string) =>
      envSchema.parse({ ...required, SSRF_ALLOW_HOSTS: value })
        .SSRF_ALLOW_HOSTS;

    it('splits on commas, trims and lowercases, to match how the guard compares names', () => {
      expect(parse(' Mock-Receiver , 127.0.0.1 ')).toEqual([
        'mock-receiver',
        '127.0.0.1',
      ]);
    });

    it('drops empty entries', () => {
      expect(parse('a,,b,')).toEqual(['a', 'b']);
    });

    it('reads an empty string as no allowed hosts', () => {
      expect(parse('')).toEqual([]);
    });
  });

  describe('SSRF_ALLOW_HOSTS_ONLY', () => {
    it('reads true and false', () => {
      const parse = (value: string) =>
        envSchema.parse({
          ...required,
          SSRF_ALLOW_HOSTS: 'mock-receiver',
          SSRF_ALLOW_HOSTS_ONLY: value,
        }).SSRF_ALLOW_HOSTS_ONLY;

      expect(parse('true')).toBe(true);
      expect(parse('false')).toBe(false);
    });

    it('refuses any other value rather than reading it as true', () => {
      expect(
        envSchema.safeParse({
          ...required,
          SSRF_ALLOW_HOSTS: 'mock-receiver',
          SSRF_ALLOW_HOSTS_ONLY: 'yes',
        }).success,
      ).toBe(false);
    });

    it('refuses true with no allowed host, which would block every delivery', () => {
      expect(
        envSchema.safeParse({ ...required, SSRF_ALLOW_HOSTS_ONLY: 'true' })
          .success,
      ).toBe(false);
    });
  });

  describe('CHAOS_TOKEN', () => {
    it('is absent by default, which leaves the kill route out', () => {
      expect(envSchema.parse(required).CHAOS_TOKEN).toBeUndefined();
    });

    it('reads an empty value, as .env.example leaves it, as absent', () => {
      expect(
        envSchema.parse({ ...required, CHAOS_TOKEN: '' }).CHAOS_TOKEN,
      ).toBeUndefined();
    });

    it('takes a token of at least 32 characters', () => {
      const token = 'x'.repeat(32);

      expect(
        envSchema.parse({ ...required, CHAOS_TOKEN: token }).CHAOS_TOKEN,
      ).toBe(token);
    });

    it('refuses a shorter token, which could be guessed', () => {
      expect(
        envSchema.safeParse({ ...required, CHAOS_TOKEN: 'x'.repeat(31) })
          .success,
      ).toBe(false);
    });
  });
});
