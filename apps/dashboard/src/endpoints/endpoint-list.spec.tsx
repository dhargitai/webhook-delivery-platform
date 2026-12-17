import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { gridClasses } from '@mui/x-data-grid';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  endpointOf,
  fakeApi,
  json,
  problem,
  renderAt,
  SESSION_KEY,
  storeSession,
  tokenFor,
} from '../testing/dashboard-harness.js';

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

  it('centers every cell that holds elements, the actions included, on its row', async () => {
    storeSession('tenant-a');
    const fetch = fakeApi(({ path }) =>
      path === '/v1/endpoints'
        ? json(200, {
            data: [endpointOf(1, 'https://hooks.acme.test/billing')],
          })
        : undefined,
    );

    renderAt('/endpoints', fetch);
    await screen.findByText('https://hooks.acme.test/billing');

    // jsdom has no layout to measure the centering by: the grid's flex-cell
    // class is what centers a cell's elements vertically, as text cells are.
    for (const field of ['url', 'status', 'circuit', 'actions']) {
      const cell = document.querySelector(
        `[role="gridcell"][data-field="${field}"]`,
      );
      expect(cell, field).not.toBeNull();
      expect(cell?.classList.contains(gridClasses['cell--flex']), field).toBe(
        true,
      );
    }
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
