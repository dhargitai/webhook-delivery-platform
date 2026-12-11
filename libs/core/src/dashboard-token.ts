import { jwtVerify, SignJWT } from 'jose';

/** PRD: the dashboard's access token lives 1 h, with no refresh in the MVP. */
export const DASHBOARD_TOKEN_TTL_SECONDS = 60 * 60;

/** HS256 is only as strong as its key; a short one can be brute-forced offline. */
const MIN_SECRET_LENGTH = 32;
const ALGORITHM = 'HS256';
const ISSUER = 'wdp-api';
const AUDIENCE = 'wdp-dashboard';
const TENANT_CLAIM = 'tenant_id';

export interface DashboardTokenClaims {
  userId: string;
  tenantId: string;
}

export interface IssuedDashboardToken {
  token: string;
  /** Seconds until the token expires. */
  expiresIn: number;
}

/**
 * The dashboard's access tokens: HS256 JWTs with one shared secret. The API
 * issues them at login; the API and the gateway verify them, and both take
 * the tenant from the `tenant_id` claim, never from the client.
 */
export class DashboardTokens {
  private readonly key: Uint8Array;

  constructor(secret: string) {
    if (secret.length < MIN_SECRET_LENGTH) {
      throw new Error(
        `the dashboard token secret must be at least ${MIN_SECRET_LENGTH} characters`,
      );
    }
    this.key = new TextEncoder().encode(secret);
  }

  async issue(
    { userId, tenantId }: DashboardTokenClaims,
    now: Date = new Date(),
  ): Promise<IssuedDashboardToken> {
    const issuedAt = Math.floor(now.getTime() / 1000);
    const token = await new SignJWT({ [TENANT_CLAIM]: tenantId })
      .setProtectedHeader({ alg: ALGORITHM })
      .setSubject(userId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt(issuedAt)
      .setExpirationTime(issuedAt + DASHBOARD_TOKEN_TTL_SECONDS)
      .sign(this.key);
    return { token, expiresIn: DASHBOARD_TOKEN_TTL_SECONDS };
  }

  /**
   * The claims of a valid token, or null for anything else (bad signature,
   * another algorithm, expired, wrong issuer or audience, missing claims), so
   * callers answer every failure the same way.
   */
  async verify(
    token: string,
    now: Date = new Date(),
  ): Promise<DashboardTokenClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        // Pinned, so a token signed with any other algorithm is refused even
        // when its signature is valid under this key.
        algorithms: [ALGORITHM],
        issuer: ISSUER,
        audience: AUDIENCE,
        // jose checks `exp` only when present; a token without one would
        // never expire. `sub` and `tenant_id` are checked below, with types.
        requiredClaims: ['exp'],
        currentDate: now,
      });
      const tenantId = payload[TENANT_CLAIM];
      const userId = payload.sub;
      if (
        typeof tenantId !== 'string' ||
        tenantId === '' ||
        typeof userId !== 'string' ||
        userId === ''
      ) {
        return null;
      }
      return { userId, tenantId };
    } catch {
      // Every jose verification failure is a refused token, not an error.
      return null;
    }
  }
}
