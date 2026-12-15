import { z } from 'zod';

/** The API refused the email and password (a 401). */
export class InvalidCredentialsError extends Error {
  constructor() {
    super('invalid email or password');
    this.name = 'InvalidCredentialsError';
  }
}

export interface Credentials {
  email: string;
  password: string;
}

export interface IssuedToken {
  token: string;
  /** Seconds the token lives. */
  expiresIn: number;
}

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.literal('Bearer'),
  expires_in: z.number().int().positive(),
});

/**
 * Exchanges a dashboard user's email and password for an access token
 * (`POST /v1/auth/tokens`). Rejects with `InvalidCredentialsError` on a 401,
 * and with a plain error on any other failure.
 */
export async function requestToken(
  fetch: typeof globalThis.fetch,
  apiUrl: string,
  credentials: Credentials,
): Promise<IssuedToken> {
  const response = await fetch(`${apiUrl}/v1/auth/tokens`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(credentials),
  });
  if (response.status === 401) {
    throw new InvalidCredentialsError();
  }
  if (response.status !== 201) {
    throw new Error(`sign-in failed with HTTP ${response.status}`);
  }
  const body = tokenResponseSchema.parse(await response.json());
  return { token: body.access_token, expiresIn: body.expires_in };
}
