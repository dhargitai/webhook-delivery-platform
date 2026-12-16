import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ApiError, createApiClient } from './api-client.js';

interface Call {
  url: string;
  method: string | undefined;
  headers: Headers;
  body: unknown;
}

/** A fetch that records each call and answers with what `respond` builds. */
function fakeFetch(respond: () => Response) {
  const calls: Call[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    // The client always sends a URL string.
    if (typeof input !== 'string') throw new Error('expected a URL string');
    calls.push({
      url: input,
      method: init?.method,
      headers: new Headers(init?.headers),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    return respond();
  };
  return { fetch, calls };
}

const json = (status: number, body: unknown, type = 'application/json') =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': type },
  });

const problem = (status: number, body: object) =>
  json(
    status,
    { type: 'about:blank', status, ...body },
    'application/problem+json',
  );

const thing = z.object({ id: z.string() });

function clientWith(respond: () => Response) {
  const { fetch, calls } = fakeFetch(respond);
  const onUnauthorized = vi.fn();
  const client = createApiClient({
    fetch,
    apiUrl: 'http://api.test',
    token: 'the-token',
    onUnauthorized,
  });
  return { client, calls, onUnauthorized };
}

describe('createApiClient', () => {
  it('sends the token and the JSON body under /v1, and returns the parsed response', async () => {
    const { client, calls } = clientWith(() => json(201, { id: 'e-1' }));

    const created = await client.post('/endpoints', thing, { url: 'x' });

    expect(created).toEqual({ id: 'e-1' });
    expect(calls).toHaveLength(1);
    const [call] = calls as [Call];
    expect(call.url).toBe('http://api.test/v1/endpoints');
    expect(call.method).toBe('POST');
    expect(call.headers.get('authorization')).toBe('Bearer the-token');
    expect(call.headers.get('content-type')).toBe('application/json');
    expect(call.body).toEqual({ url: 'x' });
  });

  it('sends no body and no content type on a GET', async () => {
    const { client, calls } = clientWith(() => json(200, { id: 'e-1' }));

    await client.get('/endpoints/e-1', thing);

    const [call] = calls as [Call];
    expect(call.method).toBe('GET');
    expect(call.body).toBeUndefined();
    expect(call.headers.has('content-type')).toBe(false);
  });

  it('resolves with nothing on a 204', async () => {
    const { client, calls } = clientWith(
      () => new Response(null, { status: 204 }),
    );

    await expect(client.delete('/endpoints/e-1')).resolves.toBeUndefined();
    expect((calls[0] as Call).method).toBe('DELETE');
  });

  it('turns a validation problem into an ApiError with its field errors', async () => {
    const { client } = clientWith(() =>
      problem(422, {
        title: 'Validation failed',
        errors: [{ path: 'url', message: 'URL must use https' }],
      }),
    );

    const error = await client
      .post('/endpoints', thing, { url: 'http://x' })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 422,
      title: 'Validation failed',
      fieldErrors: [{ path: 'url', message: 'URL must use https' }],
    });
  });

  it('keeps the detail and the code of a domain problem', async () => {
    const { client } = clientWith(() =>
      problem(422, {
        title: 'URL not allowed',
        detail: '169.254.169.254 is link-local',
        code: 'URL_NOT_ALLOWED',
      }),
    );

    await expect(client.post('/endpoints', thing, {})).rejects.toMatchObject({
      status: 422,
      detail: '169.254.169.254 is link-local',
      code: 'URL_NOT_ALLOWED',
      fieldErrors: [],
    });
  });

  it('turns an error that is not problem JSON into an ApiError with its status', async () => {
    const { client } = clientWith(
      () => new Response('Bad Gateway', { status: 502 }),
    );

    const error = await client
      .get('/endpoints', thing)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 502, fieldErrors: [] });
  });

  it('reads how long a 429 asks to wait from its Retry-After header', async () => {
    const { client } = clientWith(() => {
      const response = problem(429, { title: 'Too Many Requests' });
      response.headers.set('retry-after', '7');
      return response;
    });

    await expect(client.post('/events/x/replays', thing)).rejects.toMatchObject(
      { status: 429, retryAfterSeconds: 7 },
    );
  });

  it('leaves the wait unknown without a Retry-After header', async () => {
    const { client } = clientWith(() =>
      problem(429, { title: 'Too Many Requests' }),
    );

    const error = await client
      .post('/events/x/replays', thing)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).retryAfterSeconds).toBeUndefined();
  });

  it('leaves the wait unknown when Retry-After is not a whole number of seconds', async () => {
    const { client } = clientWith(() => {
      const response = problem(429, { title: 'Too Many Requests' });
      response.headers.set('retry-after', 'soon');
      return response;
    });

    const error = await client
      .post('/events/x/replays', thing)
      .catch((e: unknown) => e);

    expect((error as ApiError).retryAfterSeconds).toBeUndefined();
  });

  it('reports a 401 once, so the session can end, and still rejects', async () => {
    const { client, onUnauthorized } = clientWith(() =>
      problem(401, { title: 'Unauthorized' }),
    );

    await expect(client.get('/endpoints', thing)).rejects.toMatchObject({
      status: 401,
    });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('does not report other errors as unauthorized', async () => {
    const { client, onUnauthorized } = clientWith(() =>
      problem(404, { title: 'Not Found' }),
    );

    await expect(client.get('/endpoints/x', thing)).rejects.toBeInstanceOf(
      ApiError,
    );
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('rejects a success response that does not match the schema', async () => {
    const { client } = clientWith(() => json(200, { name: 'no id' }));

    const error = await client
      .get('/endpoints/x', thing)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(ApiError);
  });
});
