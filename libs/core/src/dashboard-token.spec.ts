import { type JWTPayload, SignJWT, UnsecuredJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import {
  DASHBOARD_TOKEN_TTL_SECONDS,
  DashboardTokens,
} from './dashboard-token.js';

const SECRET = 'a-dashboard-secret-of-at-least-32-chars';
const CLAIMS = { userId: 'user-1', tenantId: 'tenant-a' };
const ISSUED_AT = new Date('2026-12-11T12:00:00Z');

/** `now` plus whole seconds. */
const after = (seconds: number) =>
  new Date(ISSUED_AT.getTime() + seconds * 1000);

/**
 * A token built by hand with the right secret, so a test changes only the one
 * thing it is about.
 */
function forge(
  payload: JWTPayload,
  {
    alg = 'HS256',
    issuer = 'wdp-api',
    audience = 'wdp-dashboard',
    secret = SECRET,
    expires = true,
  }: {
    alg?: string;
    issuer?: string;
    audience?: string;
    secret?: string;
    expires?: boolean;
  } = {},
): Promise<string> {
  const iat = Math.floor(ISSUED_AT.getTime() / 1000);
  const jwt = new SignJWT(payload)
    .setProtectedHeader({ alg })
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt(iat);
  if (expires) jwt.setExpirationTime(iat + DASHBOARD_TOKEN_TTL_SECONDS);
  return jwt.sign(new TextEncoder().encode(secret));
}

describe('DashboardTokens', () => {
  const tokens = new DashboardTokens(SECRET);

  it('verifies the token it issued, giving back its user and tenant', async () => {
    const { token, expiresIn } = await tokens.issue(CLAIMS, ISSUED_AT);

    expect(expiresIn).toBe(3600);
    await expect(tokens.verify(token, after(1))).resolves.toEqual(CLAIMS);
  });

  it('keeps a token valid for one hour, and not a second longer', async () => {
    const { token } = await tokens.issue(CLAIMS, ISSUED_AT);

    await expect(tokens.verify(token, after(3599))).resolves.toEqual(CLAIMS);
    await expect(tokens.verify(token, after(3600))).resolves.toBeNull();
  });

  it('refuses a signed token that carries no expiry, which would never expire', async () => {
    const token = await forge(
      { sub: 'user-1', tenant_id: 'tenant-a' },
      { expires: false },
    );

    await expect(tokens.verify(token, after(1))).resolves.toBeNull();
  });

  it('refuses a token issued with another secret', async () => {
    const other = new DashboardTokens('another-secret-that-is-32-chars-long');
    const { token } = await other.issue(CLAIMS, ISSUED_AT);

    await expect(tokens.verify(token, after(1))).resolves.toBeNull();
  });

  it('refuses an unsigned token (alg none) carrying valid claims', async () => {
    const iat = Math.floor(ISSUED_AT.getTime() / 1000);
    const token = new UnsecuredJWT({ sub: 'user-1', tenant_id: 'tenant-a' })
      .setIssuer('wdp-api')
      .setAudience('wdp-dashboard')
      .setIssuedAt(iat)
      .setExpirationTime(iat + 3600)
      .encode();

    await expect(tokens.verify(token, after(1))).resolves.toBeNull();
  });

  it('refuses a token signed with another algorithm, even with the right secret', async () => {
    const token = await forge(
      { sub: 'user-1', tenant_id: 'tenant-a' },
      { alg: 'HS512' },
    );

    await expect(tokens.verify(token, after(1))).resolves.toBeNull();
  });

  it.each([
    { name: 'another audience', options: { audience: 'wdp-other' } },
    { name: 'another issuer', options: { issuer: 'someone-else' } },
  ])('refuses a token for $name', async ({ options }) => {
    const token = await forge(
      { sub: 'user-1', tenant_id: 'tenant-a' },
      options,
    );

    await expect(tokens.verify(token, after(1))).resolves.toBeNull();
  });

  it.each([
    { name: 'no tenant', payload: { sub: 'user-1' } },
    { name: 'a numeric tenant', payload: { sub: 'user-1', tenant_id: 42 } },
    { name: 'an empty tenant', payload: { sub: 'user-1', tenant_id: '' } },
    { name: 'no subject', payload: { tenant_id: 'tenant-a' } },
    { name: 'an empty subject', payload: { sub: '', tenant_id: 'tenant-a' } },
  ])('refuses a signed token with $name', async ({ payload }) => {
    const token = await forge(payload);

    await expect(tokens.verify(token, after(1))).resolves.toBeNull();
  });

  it('refuses a token whose payload was swapped for another tenant', async () => {
    const { token } = await tokens.issue(CLAIMS, ISSUED_AT);
    const [header, payload, signature] = token.split('.');
    const claims = JSON.parse(
      Buffer.from(payload ?? '', 'base64url').toString(),
    ) as JWTPayload;
    const swapped = Buffer.from(
      JSON.stringify({ ...claims, tenant_id: 'tenant-b' }),
    ).toString('base64url');

    await expect(
      tokens.verify(`${header}.${swapped}.${signature}`, after(1)),
    ).resolves.toBeNull();
  });

  it.each(['', 'not-a-token', 'a.b.c'])(
    'answers null for %j',
    async (token) => {
      await expect(tokens.verify(token, after(1))).resolves.toBeNull();
    },
  );

  it('refuses a secret shorter than 32 characters', () => {
    expect(() => new DashboardTokens('x'.repeat(31))).toThrow(/32/);
    expect(() => new DashboardTokens('x'.repeat(32))).not.toThrow();
  });
});
