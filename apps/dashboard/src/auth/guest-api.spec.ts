import { describe, expect, it } from 'vitest';
import { GuestSignInError, requestGuestToken } from './guest-api.js';

const API = 'http://api.test';

/** A fetch that records what it was sent and answers with `response`. */
function answering(response: Response) {
  const sent: { url: string; method: string | undefined; body: unknown }[] = [];
  const fetch: typeof globalThis.fetch = (input, init) => {
    sent.push({
      url:
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
      method: init?.method,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    return Promise.resolve(response);
  };
  return { fetch, sent };
}

const problem = (status: number, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ title: 'x', status }), {
    status,
    headers: { 'content-type': 'application/problem+json', ...headers },
  });

describe('requestGuestToken', () => {
  it('sends the invite and answers with the token and how long it lives', async () => {
    const { fetch, sent } = answering(
      new Response(
        JSON.stringify({
          access_token: 'jwt',
          token_type: 'Bearer',
          expires_in: 3600,
        }),
        { status: 201, headers: { 'content-type': 'application/json' } },
      ),
    );

    await expect(requestGuestToken(fetch, API, 'alice')).resolves.toEqual({
      token: 'jwt',
      expiresIn: 3600,
    });
    expect(sent).toEqual([
      {
        url: 'http://api.test/v1/auth/guests',
        method: 'POST',
        body: { invite: 'alice' },
      },
    ]);
  });

  it.each([
    [403, {}, 'invalid_invite', undefined],
    [503, { 'retry-after': '120' }, 'full', 120],
    [404, {}, 'unavailable', undefined],
    [500, {}, 'failed', undefined],
  ] as const)(
    'reads a %i as %s',
    async (status, headers, reason, retryAfterSeconds) => {
      const { fetch } = answering(problem(status, headers));

      const refused = requestGuestToken(fetch, API, 'alice');

      await expect(refused).rejects.toBeInstanceOf(GuestSignInError);
      await expect(refused).rejects.toMatchObject({
        reason,
        retryAfterSeconds,
      });
    },
  );
});
