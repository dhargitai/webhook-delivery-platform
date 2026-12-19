import { describe, expect, it } from 'vitest';
import { envSchema } from './env.schema.js';

// 32 bytes, 0x00..0x1f.
const KEK = Buffer.from(Array.from({ length: 32 }, (_, i) => i));

const required = {
  DATABASE_URL: 'postgres://u:p@localhost/db',
  REDIS_URL: 'redis://localhost',
  MONGO_URL: 'mongodb://localhost:27017',
  SECRETS_KEK_V1: KEK.toString('base64'),
  DASHBOARD_JWT_SECRET: 'a-dashboard-secret-of-at-least-32-chars',
};

describe('api env schema', () => {
  it('applies the PRD defaults', () => {
    expect(envSchema.parse(required)).toEqual({
      ...required,
      SECRETS_KEK_V1: KEK,
      PORT: 3000,
      INGEST_RATE_PER_SECOND: 100,
      INGEST_BURST: 200,
      SSRF_ALLOW_HOSTS: [],
      SSRF_ALLOW_HOSTS_ONLY: false,
      DEMO_INVITE_CODES: [],
      DEMO_MAX_GUESTS: 10,
      DEMO_GUEST_TTL_SECONDS: 3600,
      DEMO_GUEST_PURGE_INTERVAL_MS: 60_000,
      DEMO_GUEST_MAX_EVENTS: 400,
      DEMO_GUEST_MAX_ENDPOINTS: 20,
      DEMO_GUEST_MAX_RUNS: 10,
      DEMO_IP_MAX_GUEST_SIGN_INS: 5,
      DEMO_IP_MAX_SCENE_RUNS: 20,
      TRUSTED_PROXY_HOPS: 0,
      DEMO_REDIS_PREFIX: 'demo:',
      MONGO_DB: 'wdp',
      DASHBOARD_ORIGIN: 'http://localhost:5173',
    });
  });

  it("takes the dashboard's origin, for CORS", () => {
    expect(
      envSchema.parse({
        ...required,
        DASHBOARD_ORIGIN: 'https://dashboard.example.com',
      }).DASHBOARD_ORIGIN,
    ).toBe('https://dashboard.example.com');
  });

  it.each([
    'DATABASE_URL',
    'REDIS_URL',
    'MONGO_URL',
    'SECRETS_KEK_V1',
    'DASHBOARD_JWT_SECRET',
  ] as const)('requires %s', (name) => {
    const { [name]: _removed, ...rest } = required;

    expect(envSchema.safeParse(rest).success).toBe(false);
  });

  it.each([
    { name: 'a port of 0', env: { PORT: '0' } },
    { name: 'a port above 65535', env: { PORT: '70000' } },
    { name: 'a non-positive rate', env: { INGEST_RATE_PER_SECOND: '0' } },
    { name: 'a fractional burst', env: { INGEST_BURST: '1.5' } },
    {
      name: 'a KEK that is not 32 bytes',
      env: { SECRETS_KEK_V1: Buffer.alloc(16).toString('base64') },
    },
    { name: 'a KEK that is not base64', env: { SECRETS_KEK_V1: 'not-a-key' } },
    { name: 'an empty MongoDB URL', env: { MONGO_URL: '' } },
    {
      name: 'a dashboard token secret under 32 characters',
      env: { DASHBOARD_JWT_SECRET: 'x'.repeat(31) },
    },
    { name: 'an empty MongoDB database name', env: { MONGO_DB: '' } },
    {
      name: 'a dashboard origin with a path',
      env: { DASHBOARD_ORIGIN: 'http://localhost:5173/' },
    },
  ])('rejects $name', ({ env }) => {
    expect(envSchema.safeParse({ ...required, ...env }).success).toBe(false);
  });

  describe('SSRF_ALLOW_HOSTS', () => {
    it.each([
      { raw: '', hosts: [] },
      { raw: 'mock-receiver', hosts: ['mock-receiver'] },
      { raw: 'mock-receiver,localhost', hosts: ['mock-receiver', 'localhost'] },
      {
        raw: ' Mock-Receiver , LOCALHOST ,',
        hosts: ['mock-receiver', 'localhost'],
      },
      { raw: ',,  ,', hosts: [] },
    ])('reads $raw as $hosts', ({ raw, hosts }) => {
      expect(
        envSchema.parse({ ...required, SSRF_ALLOW_HOSTS: raw })
          .SSRF_ALLOW_HOSTS,
      ).toEqual(hosts);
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

  describe('the public demo', () => {
    it('reads the invite codes, trimmed, keeping their case', () => {
      expect(
        envSchema.parse({ ...required, DEMO_INVITE_CODES: ' Alice-X , bob,, ' })
          .DEMO_INVITE_CODES,
      ).toEqual(['Alice-X', 'bob']);
    });

    it('reads the guest cap and lifetime as numbers', () => {
      const env = envSchema.parse({
        ...required,
        DEMO_MAX_GUESTS: '3',
        DEMO_GUEST_TTL_SECONDS: '600',
      });

      expect(env.DEMO_MAX_GUESTS).toBe(3);
      expect(env.DEMO_GUEST_TTL_SECONDS).toBe(600);
    });

    it('reads how often expired guests are deleted', () => {
      expect(
        envSchema.parse({ ...required, DEMO_GUEST_PURGE_INTERVAL_MS: '100' })
          .DEMO_GUEST_PURGE_INTERVAL_MS,
      ).toBe(100);
    });

    it.each([
      { DEMO_MAX_GUESTS: '0' },
      { DEMO_GUEST_TTL_SECONDS: '0' },
      { DEMO_GUEST_TTL_SECONDS: '1.5' },
      { DEMO_GUEST_PURGE_INTERVAL_MS: '0' },
    ])('refuses %o', (env) => {
      expect(envSchema.safeParse({ ...required, ...env }).success).toBe(false);
    });
  });

  describe("the demo's scene runs", () => {
    const scenes = {
      DEMO_RECEIVER_URL: 'http://mock-receiver:4000',
      DEMO_RECEIVER_CONTROL_URL: 'http://mock-receiver:4000',
      DEMO_WORKER_URL: 'http://worker:3001',
      CHAOS_TOKEN: 'x'.repeat(32),
    };

    it('reads the addresses and the worker kill token', () => {
      expect(envSchema.parse({ ...required, ...scenes })).toMatchObject(scenes);
    });

    it('leaves them out by default, and reads an empty value as unset', () => {
      const env = envSchema.parse({ ...required, CHAOS_TOKEN: '' });

      expect(env.DEMO_RECEIVER_URL).toBeUndefined();
      expect(env.DEMO_WORKER_URL).toBeUndefined();
      expect(env.CHAOS_TOKEN).toBeUndefined();
    });

    it.each([
      { DEMO_WORKER_URL: 'not a url' },
      { CHAOS_TOKEN: 'x'.repeat(31) },
    ])('refuses %o', (env) => {
      expect(
        envSchema.safeParse({ ...required, ...scenes, ...env }).success,
      ).toBe(false);
    });
  });

  describe('TRUSTED_PROXY_HOPS', () => {
    it('reads how many proxies stand in front of the API', () => {
      expect(
        envSchema.parse({ ...required, TRUSTED_PROXY_HOPS: '2' })
          .TRUSTED_PROXY_HOPS,
      ).toBe(2);
    });

    it.each(['-1', '1.5', 'yes'])('refuses %s', (value) => {
      expect(
        envSchema.safeParse({ ...required, TRUSTED_PROXY_HOPS: value }).success,
      ).toBe(false);
    });
  });

  describe('CONTACT_EMAIL', () => {
    it('reads the About page contact address', () => {
      expect(
        envSchema.parse({ ...required, CONTACT_EMAIL: 'someone@example.test' })
          .CONTACT_EMAIL,
      ).toBe('someone@example.test');
    });

    it('reads an empty value, as .env.example leaves it, as unset', () => {
      expect(
        envSchema.parse({ ...required, CONTACT_EMAIL: '' }).CONTACT_EMAIL,
      ).toBeUndefined();
    });

    it('refuses an address that is not one, rather than showing it', () => {
      expect(
        envSchema.safeParse({ ...required, CONTACT_EMAIL: 'not-an-address' })
          .success,
      ).toBe(false);
    });
  });
});
