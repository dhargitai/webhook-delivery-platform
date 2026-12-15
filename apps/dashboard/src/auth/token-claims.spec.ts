// @vitest-environment node
// jose's key check fails under jsdom (its Uint8Array is another realm's), and
// tenantIdOf needs nothing from the DOM.
import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { tenantIdOf } from './token-claims.js';

describe('tenantIdOf', () => {
  it('reads the tenant from a token signed as the API signs it', async () => {
    // The claims and header DashboardTokens issues (@wdp/core), built here
    // with jose itself so the browser app does not import the server's code.
    const token = await new SignJWT({ tenant_id: 'tenant-a' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('user-1')
      .setIssuer('wdp-api')
      .setAudience('wdp-dashboard')
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode('x'.repeat(32)));

    expect(tenantIdOf(token)).toBe('tenant-a');
  });

  it('reads a payload whose base64url uses - and _', () => {
    // "?>?" encodes to Pz4_ and "~~~" to fn5-: both need the URL alphabet.
    const payload = btoa(JSON.stringify({ tenant_id: 'tenant-?>?~~~' }))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/, '');

    expect(tenantIdOf(`h.${payload}.s`)).toBe('tenant-?>?~~~');
  });

  it.each([
    { name: 'a value that is not a token', token: 'not-a-token' },
    { name: 'a payload that is not JSON', token: `h.${btoa('{oops')}.s` },
    { name: 'a payload without a tenant', token: `h.${btoa('{"sub":"u"}')}.s` },
    { name: 'an empty tenant', token: `h.${btoa('{"tenant_id":""}')}.s` },
  ])('reads no tenant from $name', ({ token }) => {
    expect(tenantIdOf(token)).toBeNull();
  });
});
