import { describe, expect, it } from 'vitest';
import { createApiClient } from '../api/api-client.js';
import {
  createEndpoint,
  deleteEndpoint,
  getEndpoint,
  listEndpoints,
  listSubscriptions,
  replaceSubscriptions,
  updateEndpoint,
} from './endpoints-api.js';

interface Call {
  path: string;
  method: string | undefined;
  body: unknown;
}

/** Answers every call with `body` (or a 204 when it is null) and records it. */
function apiAnswering(status: number, body: unknown) {
  const calls: Call[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    // The client always sends a URL string.
    if (typeof input !== 'string') throw new Error('expected a URL string');
    calls.push({
      path: input.replace('http://api.test', ''),
      method: init?.method,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    return body === null
      ? new Response(null, { status })
      : new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' },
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

const ID = '0193b5a2-7c1e-7a3b-9f00-000000000001';

const wire = {
  id: ID,
  url: 'https://hooks.acme.test/in',
  description: 'billing',
  status: 'active',
  created_at: '2026-12-16T09:00:00.000Z',
};

const endpoint = {
  id: ID,
  url: 'https://hooks.acme.test/in',
  description: 'billing',
  status: 'active',
  createdAt: new Date('2026-12-16T09:00:00.000Z'),
};

describe('endpoints API', () => {
  it('lists the endpoints, mapped from the wire shape', async () => {
    const { client, calls } = apiAnswering(200, { data: [wire] });

    expect(await listEndpoints(client)).toEqual([endpoint]);
    expect(calls).toEqual([
      { path: '/v1/endpoints', method: 'GET', body: undefined },
    ]);
  });

  it('reads one endpoint', async () => {
    const { client, calls } = apiAnswering(200, wire);

    expect(await getEndpoint(client, ID)).toEqual(endpoint);
    expect(calls[0]?.path).toBe(`/v1/endpoints/${ID}`);
  });

  it('creates an endpoint and hands back its secret, shown this once', async () => {
    const { client, calls } = apiAnswering(201, {
      ...wire,
      secret: 'whsec_abc',
    });

    const created = await createEndpoint(client, {
      url: 'https://hooks.acme.test/in',
      description: 'billing',
    });

    expect(created).toEqual({ endpoint, secret: 'whsec_abc' });
    expect(calls).toEqual([
      {
        path: '/v1/endpoints',
        method: 'POST',
        body: { url: 'https://hooks.acme.test/in', description: 'billing' },
      },
    ]);
  });

  it('sends only the changes of an update', async () => {
    const { client, calls } = apiAnswering(200, {
      ...wire,
      status: 'disabled',
    });

    const updated = await updateEndpoint(client, ID, { status: 'disabled' });

    expect(updated.status).toBe('disabled');
    expect(calls).toEqual([
      {
        path: `/v1/endpoints/${ID}`,
        method: 'PATCH',
        body: { status: 'disabled' },
      },
    ]);
  });

  it('deletes an endpoint', async () => {
    const { client, calls } = apiAnswering(204, null);

    await deleteEndpoint(client, ID);

    expect(calls).toEqual([
      { path: `/v1/endpoints/${ID}`, method: 'DELETE', body: undefined },
    ]);
  });

  it('reads and replaces the subscription set', async () => {
    const { client, calls } = apiAnswering(200, {
      event_types: ['invoice.failed', 'invoice.paid'],
    });

    expect(await listSubscriptions(client, ID)).toEqual([
      'invoice.failed',
      'invoice.paid',
    ]);
    expect(
      await replaceSubscriptions(client, ID, [
        'invoice.paid',
        'invoice.failed',
      ]),
    ).toEqual(['invoice.failed', 'invoice.paid']);
    expect(calls).toEqual([
      {
        path: `/v1/endpoints/${ID}/subscriptions`,
        method: 'GET',
        body: undefined,
      },
      {
        path: `/v1/endpoints/${ID}/subscriptions`,
        method: 'PUT',
        body: { event_types: ['invoice.paid', 'invoice.failed'] },
      },
    ]);
  });
});
