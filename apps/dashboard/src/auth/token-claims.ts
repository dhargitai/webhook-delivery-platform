import { z } from 'zod';

const claimsSchema = z.object({ tenant_id: z.string().min(1) });

/**
 * The tenant a dashboard token names, for display only. Nothing here checks
 * the signature: the API and the gateway verify every token they receive.
 */
export function tenantIdOf(token: string): string | null {
  const payload = token.split('.')[1];
  if (payload === undefined) {
    return null;
  }
  try {
    // JWTs use base64url without padding; atob reads standard base64 only.
    const base64 = payload.replaceAll('-', '+').replaceAll('_', '/');
    const claims = claimsSchema.safeParse(JSON.parse(atob(base64)));
    return claims.success ? claims.data.tenant_id : null;
  } catch {
    // Not base64 or not JSON: no claims to read.
    return null;
  }
}
