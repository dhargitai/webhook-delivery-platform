import { z } from 'zod';
import type { IssuedToken } from './login-api.js';

export type GuestSignInRefusal =
  /** 403: the invite link is not one the demo handed out. */
  | 'invalid_invite'
  /** 503: as many guests as the demo allows are using it. */
  | 'full'
  /** 404: this stack has no public demo. */
  | 'unavailable'
  /** Anything else. */
  | 'failed';

/** The API did not let the visitor in, and why. */
export class GuestSignInError extends Error {
  constructor(
    readonly reason: GuestSignInRefusal,
    /** When the demo is full: whole seconds until a place frees up. */
    readonly retryAfterSeconds?: number,
  ) {
    super(`guest sign-in refused: ${reason}`);
    this.name = 'GuestSignInError';
  }
}

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.literal('Bearer'),
  expires_in: z.number().int().positive(),
});

const REFUSALS: Record<number, GuestSignInRefusal> = {
  403: 'invalid_invite',
  404: 'unavailable',
  503: 'full',
};

/**
 * Turns the invite code from the visitor's link into a session of a fresh
 * guest tenant (`POST /v1/auth/guests`), answering as the login does.
 */
export async function requestGuestToken(
  fetch: typeof globalThis.fetch,
  apiUrl: string,
  invite: string,
): Promise<IssuedToken> {
  const response = await fetch(`${apiUrl}/v1/auth/guests`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ invite }),
  });
  if (response.status !== 201) {
    const retryAfter = Number(response.headers.get('retry-after'));
    throw new GuestSignInError(
      REFUSALS[response.status] ?? 'failed',
      response.status === 503 && Number.isInteger(retryAfter) && retryAfter > 0
        ? retryAfter
        : undefined,
    );
  }
  const body = tokenResponseSchema.parse(await response.json());
  return { token: body.access_token, expiresIn: body.expires_in };
}
