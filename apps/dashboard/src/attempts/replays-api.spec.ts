import { describe, expect, it } from 'vitest';
import { ApiError, createApiClient } from '../api/api-client.js';
import { replayEvent } from './replays-api.js';

interface Call {
  path: string;
  method: string | undefined;
  contentType: string | null;
  body: string | undefined;
}

/** Answers every call with `status` and `body`, and records each one. */
function apiAnswering(
  status: number,
  body: unknown,
  type = 'application/json',
) {
  const calls: Call[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    // The client always sends a URL string.
    if (typeof input !== 'string') throw new Error('expected a URL string');
    calls.push({
      path: input.replace('http://api.test', ''),
      method: init?.method,
      contentType: new Headers(init?.headers).get('content-type'),
      body: typeof init?.body === 'string' ? init.body : undefined,
    });
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': type },
    });
  };
  const client = createApiClient({
    fetch,
    apiUrl: 'http://api.test',
    token: 't',
    onUnauthorized: () => {},
  });
  return { client, calls };
}

const EVENT = '0193b5a2-7c1e-7a3b-9f00-0000000000e1';
const ENDPOINT = '0193b5a2-7c1e-7a3b-9f00-0000000000d1';
const REPLAY = '0193b5a2-7c1e-7a3b-9f00-0000000000f1';

describe('replays API', () => {
  it("replays one delivery: the event's replay naming its endpoint", async () => {
    const { client, calls } = apiAnswering(202, { replay_id: REPLAY });

    expect(await replayEvent(client, EVENT, ENDPOINT)).toBe(REPLAY);
    expect(calls).toEqual([
      {
        path: `/v1/events/${EVENT}/replays`,
        method: 'POST',
        contentType: 'application/json',
        body: JSON.stringify({ endpoint_id: ENDPOINT }),
      },
    ]);
  });

  it('replays a whole event with no body, so it goes to its current subscribers', async () => {
    const { client, calls } = apiAnswering(202, { replay_id: REPLAY });

    expect(await replayEvent(client, EVENT)).toBe(REPLAY);
    expect(calls).toEqual([
      {
        path: `/v1/events/${EVENT}/replays`,
        method: 'POST',
        contentType: null,
        body: undefined,
      },
    ]);
  });

  it('encodes the event id into the path', async () => {
    const { client, calls } = apiAnswering(202, { replay_id: REPLAY });

    await replayEvent(client, 'a/b');

    expect(calls[0]?.path).toBe('/v1/events/a%2Fb/replays');
  });

  it('rejects with the reason the API gives', async () => {
    const { client } = apiAnswering(
      404,
      {
        type: 'about:blank',
        status: 404,
        title: 'Not Found',
        detail: `Event ${EVENT} not found`,
        code: 'EVENT_NOT_FOUND',
      },
      'application/problem+json',
    );

    const error = await replayEvent(client, EVENT).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 404,
      detail: `Event ${EVENT} not found`,
    });
  });
});
