import { describe, expect, it } from 'vitest';
import { envSchema } from './env.schema.js';

const required = {
  DASHBOARD_JWT_SECRET: 'a-dashboard-secret-of-at-least-32-chars',
};

describe('gateway env schema', () => {
  it('defaults the port to 3003, the one Compose maps', () => {
    expect(envSchema.parse(required)).toEqual({ ...required, PORT: 3003 });
  });

  it('reads the port from its string form', () => {
    expect(envSchema.parse({ ...required, PORT: '4100' }).PORT).toBe(4100);
  });

  it('requires the dashboard token secret, the one the API signs with', () => {
    expect(envSchema.safeParse({}).success).toBe(false);
  });

  it('rejects a dashboard token secret under 32 characters', () => {
    expect(
      envSchema.safeParse({ DASHBOARD_JWT_SECRET: 'x'.repeat(31) }).success,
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
