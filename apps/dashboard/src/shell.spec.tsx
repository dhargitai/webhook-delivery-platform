import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  fakeApi,
  fakeConnectLive,
  json,
  renderAt,
  storeSession,
} from './testing/dashboard-harness.js';

const PHONE = 375;
const DESKTOP = 1280;

const noEndpoints = fakeApi(({ path }) =>
  path === '/v1/endpoints' ? json(200, { data: [] }) : undefined,
);

describe('the app bar', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it('keeps the tenant and sign-out in a menu on a phone', async () => {
    storeSession('tenant-a');
    const user = userEvent.setup();
    renderAt('/endpoints', noEndpoints, { viewportWidth: PHONE });
    await screen.findByText('No endpoints yet');

    expect(screen.queryByText('Signed in to tenant tenant-a')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Account menu' }));
    const menu = screen.getByRole('menu');
    expect(
      within(menu).getByText('Signed in to tenant tenant-a'),
    ).toBeDefined();
    await user.click(within(menu).getByRole('menuitem', { name: 'Sign out' }));

    expect(
      await screen.findByRole('heading', { name: 'Sign in' }),
    ).toBeDefined();
  });

  it('shows the live connection on the bar itself on a phone', async () => {
    storeSession('tenant-a');
    const live = fakeConnectLive();
    renderAt('/endpoints', noEndpoints, {
      viewportWidth: PHONE,
      connectLive: live.connectLive,
    });
    await screen.findByText('No endpoints yet');

    live.open().fire('connect');
    expect(screen.getByRole('img', { name: 'Live: connected' })).toBeDefined();

    live.open().fire('disconnect', { active: true });
    expect(
      screen.getByRole('img', { name: 'Live: disconnected' }),
    ).toBeDefined();
  });

  it('shows the tenant and sign-out directly on a wide screen', async () => {
    storeSession('tenant-a');
    renderAt('/endpoints', noEndpoints, { viewportWidth: DESKTOP });
    await screen.findByText('No endpoints yet');

    expect(screen.getByText('Signed in to tenant tenant-a')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Account menu' })).toBeNull();
  });
});
