import { describe, expect, it } from 'vitest';
import { createApiClient } from '../api/api-client.js';
import {
  createEndpoint,
  deleteEndpoint,
  getCircuit,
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

  describe('circuit', () => {
    it('reads a closed circuit as its state alone', async () => {
      const { client, calls } = apiAnswering(200, {
        state: 'closed',
        level: 0,
        open_until: null,
      });

      expect(await getCircuit(client, ID)).toEqual({ state: 'closed' });
      expect(calls).toEqual([
        { path: `/v1/endpoints/${ID}/circuit`, method: 'GET', body: undefined },
      ]);
    });

    it('reads an open circuit with its level and when it can reopen', async () => {
      const { client } = apiAnswering(200, {
        state: 'open',
        level: 2,
        open_until: '2026-12-17T10:00:30.000Z',
      });

      expect(await getCircuit(client, ID)).toEqual({
        state: 'open',
        level: 2,
        openUntil: new Date('2026-12-17T10:00:30.000Z'),
      });
    });

    it('keeps a half-open circuit half-open', async () => {
      const { client } = apiAnswering(200, {
        state: 'half_open',
        level: 1,
        open_until: '2026-12-17T09:59:00.000Z',
      });

      expect(await getCircuit(client, ID)).toEqual({
        state: 'half_open',
        level: 1,
        openUntil: new Date('2026-12-17T09:59:00.000Z'),
      });
    });

    it('refuses an open circuit with no reopening time', async () => {
      const { client } = apiAnswering(200, {
        state: 'open',
        level: 0,
        open_until: null,
      });

      await expect(getCircuit(client, ID)).rejects.toThrow();
    });

    it('encodes the endpoint id in the path', async () => {
      const { client, calls } = apiAnswering(200, {
        state: 'closed',
        level: 0,
        open_until: null,
      });

      await getCircuit(client, 'a/b');

      expect(calls[0]?.path).toBe('/v1/endpoints/a%2Fb/circuit');
    });
  });
});
