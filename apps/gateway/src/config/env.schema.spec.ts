import { describe, expect, it } from 'vitest';
import { envSchema } from './env.schema.js';

const required = {
  DASHBOARD_JWT_SECRET: 'a-dashboard-secret-of-at-least-32-chars',
  RABBITMQ_URL: 'amqp://guest:guest@localhost:5672',
};

describe('gateway env schema', () => {
  it('defaults the port to 3003, the one Compose maps', () => {
    expect(envSchema.parse(required).PORT).toBe(3003);
  });

  it("defaults the broker namespace to the services' own, wdp", () => {
    expect(envSchema.parse(required).BROKER_NAMESPACE).toBe('wdp');
  });

  it("defaults the dashboard's origin to the Vite dev server's", () => {
    expect(envSchema.parse(required).DASHBOARD_ORIGIN).toBe(
      'http://localhost:5173',
    );
  });

  it("takes the dashboard's origin, for the Socket.IO CORS headers", () => {
    expect(
      envSchema.parse({
        ...required,
        DASHBOARD_ORIGIN: 'https://dashboard.example.com',
      }).DASHBOARD_ORIGIN,
    ).toBe('https://dashboard.example.com');
  });

  it('rejects a dashboard origin that is not a bare origin', () => {
    expect(
      envSchema.safeParse({
        ...required,
        DASHBOARD_ORIGIN: 'http://localhost:5173/app',
      }).success,
    ).toBe(false);
  });

  it('requires the broker URL, where the live attempt feed comes from', () => {
    const { RABBITMQ_URL: _omitted, ...rest } = required;
    expect(envSchema.safeParse(rest).success).toBe(false);
  });

  it('reads the port from its string form', () => {
    expect(envSchema.parse({ ...required, PORT: '4100' }).PORT).toBe(4100);
  });

  it('requires the dashboard token secret, the one the API signs with', () => {
    expect(envSchema.safeParse({}).success).toBe(false);
  });

  it('rejects a dashboard token secret under 32 characters', () => {
    expect(
      envSchema.safeParse({ ...required, DASHBOARD_JWT_SECRET: 'x'.repeat(31) })
        .success,
    ).toBe(false);
  });

  it.each([
    { name: 'a port of 0', port: '0' },
    { name: 'a negative port', port: '-1' },
    { name: 'a fractional port', port: '30.5' },
    { name: 'a non-numeric port', port: 'http' },
  ])('rejects $name', ({ port }) => {
    expect(envSchema.safeParse({ ...required, PORT: port }).success).toBe(
      false,
    );
  });
});
