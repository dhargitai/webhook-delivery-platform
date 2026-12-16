import { QueryClient } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { render } from '@testing-library/react';
import type { ConnectLive } from '../live/live-connection.js';
import { Root } from '../root.js';

/** Test helpers for rendering the signed-in dashboard against a fake API. */

export const config = {
  apiUrl: 'http://api.test',
  gatewayUrl: 'http://gateway.test',
};

export const SESSION_KEY = 'wdp.session';

/** A token shaped like the API's; the dashboard only reads its payload. */
export function tokenFor(tenantId: string): string {
  const part = (value: object) =>
    btoa(JSON.stringify(value))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/, '');
  return `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: 'user-1', tenant_id: tenantId })}.signature`;
}

/** Signs `tenantId`'s user in, as a reload with a live session would find it. */
export function storeSession(tenantId: string): void {
  window.sessionStorage.setItem(
    SESSION_KEY,
    JSON.stringify({
      token: tokenFor(tenantId),
      expiresAt: Date.now() + 60_000,
    }),
  );
}

export const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

export const problem = (status: number, title: string, extra: object = {}) =>
  new Response(
    JSON.stringify({ type: 'about:blank', title, status, ...extra }),
    {
      status,
      headers: { 'content-type': 'application/problem+json' },
    },
  );

export interface ApiRequest {
  method: string;
  path: string;
  /** The tenant named by the bearer token's claim, if any. */
  tenantId: string | null;
  /** The parsed JSON body, if one was sent. */
  body: unknown;
}

export type Handler = (
  request: ApiRequest,
) => Response | Promise<Response> | undefined;

function tenantOf(authorization: string | null): string | null {
  const payload = authorization?.replace(/^Bearer /, '').split('.')[1];
  if (payload === undefined) return null;
  const claims: unknown = JSON.parse(
    atob(payload.replaceAll('-', '+').replaceAll('_', '/')),
  );
  return typeof claims === 'object' &&
    claims !== null &&
    'tenant_id' in claims &&
    typeof claims.tenant_id === 'string'
    ? claims.tenant_id
    : null;
}

/**
 * A fetch that hands each request, with the tenant its token names, to
 * `handle`. A request the test did not expect answers 500.
 */
export function fakeApi(handle: Handler) {
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (typeof input !== 'string') throw new Error('expected a URL string');
    const response = await handle({
      method: init?.method ?? 'GET',
      path: input.replace(config.apiUrl, ''),
      tenantId: tenantOf(new Headers(init?.headers).get('authorization')),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    return response ?? problem(500, 'Internal Server Error');
  };
  return fetch;
}

export interface WireEndpoint {
  id: string;
  url: string;
  description: string | null;
  status: string;
  created_at: string;
}

export const endpointOf = (
  id: number,
  url: string,
  extra: { description?: string | null; status?: string } = {},
): WireEndpoint => ({
  id: `0193b5a2-7c1e-7a3b-9f00-${String(id).padStart(12, '0')}`,
  url,
  description: extra.description ?? null,
  status: extra.status ?? 'active',
  created_at: '2026-12-16T09:00:00.000Z',
});

/**
 * The endpoint routes of the API, in memory, one tenant's endpoints apart
 * from another's. Every request is recorded; `failNext` answers the next
 * matching one with a given response instead.
 */
export class FakeEndpointApi {
  readonly requests: ApiRequest[] = [];
  private readonly endpoints = new Map<string, WireEndpoint[]>();
  private readonly subscriptions = new Map<string, string[]>();
  private readonly failures: {
    method: string;
    path: string;
    response: Response;
  }[] = [];
  private counter = 0;

  constructor(readonly tenantId: string) {}

  /** An endpoint the tenant already has. */
  seed(
    url: string,
    extra: { description?: string | null; status?: string } = {},
  ) {
    this.counter += 1;
    const endpoint = endpointOf(this.counter, url, extra);
    this.endpointsOf(this.tenantId).push(endpoint);
    return endpoint;
  }

  /** Subscriptions the endpoint already has. */
  subscribe(id: string, eventTypes: string[]): void {
    this.subscriptions.set(id, [...eventTypes].sort());
  }

  /** Deletes an endpoint as another tab or an API client would, unseen. */
  deleteElsewhere(id: string): void {
    const endpoints = this.endpointsOf(this.tenantId);
    endpoints.splice(
      endpoints.findIndex((e) => e.id === id),
      1,
    );
  }

  failNext(method: string, path: string, response: Response): void {
    this.failures.push({ method, path, response });
  }

  /** The requests that changed something, without the reads. */
  writes(): ApiRequest[] {
    return this.requests.filter((r) => r.method !== 'GET');
  }

  readonly fetch = fakeApi((request) => {
    this.requests.push(request);
    const failure = this.failures.find(
      (f) => f.method === request.method && f.path === request.path,
    );
    if (failure !== undefined) {
      this.failures.splice(this.failures.indexOf(failure), 1);
      return failure.response;
    }
    if (request.tenantId === null) return problem(401, 'Unauthorized');
    return this.handle(request, this.endpointsOf(request.tenantId));
  });

  private handle(
    { method, path, body }: ApiRequest,
    endpoints: WireEndpoint[],
  ): Response | undefined {
    if (path === '/v1/endpoints' && method === 'GET') {
      return json(200, { data: endpoints });
    }
    if (path === '/v1/endpoints' && method === 'POST') {
      const input = body as { url: string; description: string | null };
      this.counter += 1;
      const endpoint = endpointOf(this.counter, input.url, {
        description: input.description,
      });
      endpoints.push(endpoint);
      return json(201, { ...endpoint, secret: `whsec_secret${this.counter}` });
    }
    const match = /^\/v1\/endpoints\/([^/]+)(\/subscriptions)?$/.exec(path);
    const endpoint = endpoints.find((e) => e.id === match?.[1]);
    if (match === null || endpoint === undefined) {
      return problem(404, 'Not Found');
    }
    if (match[2] !== undefined) {
      if (method === 'PUT') {
        const types = (body as { event_types: string[] }).event_types;
        this.subscriptions.set(endpoint.id, [...new Set(types)].sort());
      }
      return json(200, {
        event_types: this.subscriptions.get(endpoint.id) ?? [],
      });
    }
    if (method === 'GET') return json(200, endpoint);
    if (method === 'PATCH') {
      Object.assign(endpoint, body);
      return json(200, endpoint);
    }
    if (method === 'DELETE') {
      endpoints.splice(endpoints.indexOf(endpoint), 1);
      return new Response(null, { status: 204 });
    }
    return undefined;
  }

  private endpointsOf(tenantId: string): WireEndpoint[] {
    let endpoints = this.endpoints.get(tenantId);
    if (endpoints === undefined) {
      endpoints = [];
      this.endpoints.set(tenantId, endpoints);
    }
    return endpoints;
  }
}

/** A live connection that never connects; these tests do not watch it. */
const quietLive: ConnectLive = () => ({
  on: () => {},
  active: true,
  close: () => {},
});

/** The dashboard at `path`, against `fetch`, rendered as a test sees it. */
export function renderAt(path: string, fetch: typeof globalThis.fetch) {
  return render(
    <Root
      config={config}
      fetch={fetch}
      connectLive={quietLive}
      history={createMemoryHistory({ initialEntries: [path] })}
      virtualizeGrids={false}
      // A failed load shows at once instead of after three retries.
      queryClient={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />,
  );
}
