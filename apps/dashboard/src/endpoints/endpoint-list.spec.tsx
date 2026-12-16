import { QueryClient } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ConnectLive } from '../live/live-connection.js';
import { Root } from '../root.js';

const config = { apiUrl: 'http://api.test', gatewayUrl: 'http://gateway.test' };
const SESSION_KEY = 'wdp.session';

/** A token shaped like the API's; the dashboard only reads its payload. */
function tokenFor(tenantId: string): string {
  const part = (value: object) =>
    btoa(JSON.stringify(value))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/, '');
  return `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: 'user-1', tenant_id: tenantId })}.signature`;
}

function storeSession(tenantId: string): void {
  window.sessionStorage.setItem(
    SESSION_KEY,
    JSON.stringify({
      token: tokenFor(tenantId),
      expiresAt: Date.now() + 60_000,
    }),
  );
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const problem = (status: number, title: string) =>
  new Response(JSON.stringify({ type: 'about:blank', title, status }), {
    status,
    headers: { 'content-type': 'application/problem+json' },
  });

interface Request {
  method: string;
  path: string;
  /** The tenant named by the bearer token's claim, if any. */
  tenantId: string | null;
}

/**
 * A fetch that hands each request, with the tenant its token names, to
 * `handle`. A request the test did not expect answers 500.
 */
function fakeApi(
  handle: (request: Request) => Response | Promise<Response> | undefined,
) {
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (typeof input !== 'string') throw new Error('expected a URL string');
    const authorization = new Headers(init?.headers).get('authorization');
    const token = authorization?.replace(/^Bearer /, '');
    const payload = token?.split('.')[1];
    const tenantId =
      payload === undefined
        ? null
        : (JSON.parse(atob(payload.replaceAll('-', '+').replaceAll('_', '/')))
            .tenant_id as string);
    const response = await handle({
      method: init?.method ?? 'GET',
      path: input.replace(config.apiUrl, ''),
      tenantId,
    });
    return response ?? problem(500, 'Internal Server Error');
  };
  return fetch;
}

const endpointOf = (
  id: number,
  url: string,
  extra: { description?: string | null; status?: string } = {},
) => ({
  id: `0193b5a2-7c1e-7a3b-9f00-00000000000${id}`,
  url,
  description: extra.description ?? null,
  status: extra.status ?? 'active',
  created_at: '2026-12-16T09:00:00.000Z',
});

/** A live connection that never connects; these tests do not watch it. */
const quietLive: ConnectLive = () => ({
  on: () => {},
  active: true,
  close: () => {},
});

function renderAt(path: string, fetch: typeof globalThis.fetch) {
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

describe('the endpoint list', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it("opens on the tenant's endpoints, as the API lists them", async () => {
    storeSession('tenant-a');
    const fetch = fakeApi(({ method, path, tenantId }) =>
      method === 'GET' && path === '/v1/endpoints' && tenantId === 'tenant-a'
        ? json(200, {
            data: [
              endpointOf(1, 'https://hooks.acme.test/billing', {
                description: 'billing',
              }),
              endpointOf(2, 'https://hooks.acme.test/paused', {
                status: 'disabled',
              }),
            ],
          })
        : undefined,
    );

    renderAt('/', fetch);

    expect(
      await screen.findByText('https://hooks.acme.test/billing'),
    ).toBeDefined();
    expect(screen.getByText('https://hooks.acme.test/paused')).toBeDefined();
    expect(screen.getByText('billing')).toBeDefined();
    expect(screen.getByText('active')).toBeDefined();
    expect(screen.getByText('disabled')).toBeDefined();
  });

  it('links each endpoint to its own page', async () => {
    storeSession('tenant-a');
    const endpoint = endpointOf(1, 'https://hooks.acme.test/billing');
    const fetch = fakeApi(({ path }) =>
      path === '/v1/endpoints' ? json(200, { data: [endpoint] }) : undefined,
    );

    renderAt('/endpoints', fetch);

    const link = await screen.findByRole('link', {
      name: 'https://hooks.acme.test/billing',
    });
    expect(link.getAttribute('href')).toBe(`/endpoints/${endpoint.id}`);
  });

  it('says so when the tenant has no endpoints yet', async () => {
    storeSession('tenant-a');
    const fetch = fakeApi(({ path }) =>
      path === '/v1/endpoints' ? json(200, { data: [] }) : undefined,
    );

    renderAt('/endpoints', fetch);

    expect(await screen.findByText('No endpoints yet')).toBeDefined();
  });

  it('says so when the endpoints cannot be loaded', async () => {
    storeSession('tenant-a');
    const fetch = fakeApi(() => problem(503, 'Service Unavailable'));

    renderAt('/endpoints', fetch);

    expect((await screen.findByRole('alert')).textContent).toMatch(
      /could not load the endpoints/i,
    );
  });

  it('goes back to the sign-in form when the API no longer accepts the token', async () => {
    storeSession('tenant-a');
    const fetch = fakeApi(() => problem(401, 'Unauthorized'));

    renderAt('/endpoints', fetch);

    expect(
      await screen.findByRole('heading', { name: 'Sign in' }),
    ).toBeDefined();
    expect(window.sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it("never shows the previous user's endpoints to the next one on the same tab", async () => {
    storeSession('tenant-a');
    const fetch = fakeApi(({ method, path, tenantId }) => {
      if (method === 'POST' && path === '/v1/auth/tokens') {
        return json(201, {
          access_token: tokenFor('tenant-b'),
          token_type: 'Bearer',
          expires_in: 3600,
        });
      }
      if (path === '/v1/endpoints' && tenantId === 'tenant-a') {
        return json(200, {
          data: [endpointOf(1, 'https://hooks.tenant-a.test/in')],
        });
      }
      if (path === '/v1/endpoints' && tenantId === 'tenant-b') {
        // Still loading: whatever shows now can only come from a cache.
        return new Promise<Response>(() => {});
      }
      return undefined;
    });
    const user = userEvent.setup();
    renderAt('/endpoints', fetch);
    await screen.findByText('https://hooks.tenant-a.test/in');

    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    await user.type(screen.getByLabelText('Email'), 'admin@b.local');
    await user.type(screen.getByLabelText('Password'), 'hunter2');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(
      await screen.findByText('Signed in to tenant tenant-b'),
    ).toBeDefined();
    expect(await screen.findByRole('progressbar')).toBeDefined();
    expect(screen.queryByText('https://hooks.tenant-a.test/in')).toBeNull();
  });
});
