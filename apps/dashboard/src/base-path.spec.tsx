import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { pathBelow } from './base-path.js';
import {
  combine,
  FakeAboutApi,
  FakeDemoApi,
  type Handler,
  json,
  renderAt,
  storeSession,
  tokenFor,
} from './testing/dashboard-harness.js';

const BASE = '/webhook-platform/';

const guestSignIn: { handler: Handler } = {
  handler: ({ method, path }) =>
    method === 'POST' && path === '/v1/auth/guests'
      ? json(201, {
          access_token: tokenFor('guest-1'),
          token_type: 'Bearer',
          expires_in: 3600,
        })
      : undefined,
};

const aboutHeading = () =>
  screen.findByRole('heading', { level: 1, name: 'About this project' });

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
});

describe('pathBelow', () => {
  it.each([
    [BASE, '/webhook-platform/about', '/about'],
    [BASE, '/webhook-platform/', '/'],
    // Without the slash, as people type it.
    [BASE, '/webhook-platform', '/'],
    // Another project, whose name only starts the same.
    [BASE, '/webhook-platform-2/about', '/webhook-platform-2/about'],
    ['/', '/about', '/about'],
    ['/', '/', '/'],
  ])('with the base %s, %s is %s', (base, address, path) => {
    expect(pathBelow(base, address)).toBe(path);
  });
});

describe('the dashboard under a folder of a domain', () => {
  it.each([
    '/webhook-platform',
    '/webhook-platform/',
    '/webhook-platform/about',
  ])('shows the About page at %s, signed out', async (path) => {
    renderAt(path, combine(new FakeAboutApi()), { basePath: BASE });

    expect(await aboutHeading()).toBeDefined();
  });

  it('keeps the About page’s links and pictures in the folder', async () => {
    renderAt('/webhook-platform/about', combine(new FakeAboutApi()), {
      basePath: BASE,
    });
    await aboutHeading();

    const inFolder = (path: string) => `/webhook-platform${path}`;
    const hrefs = screen
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'))
      .filter((href) => href?.startsWith('/'));
    expect(hrefs).toEqual([
      inFolder('/visualizer/'),
      inFolder('/architecture/target-architecture.html'),
      inFolder('/architecture/index.html'),
      inFolder('/architecture/target-architecture.html'),
      inFolder('/architecture/event-path.html'),
      inFolder('/architecture/delivery-lifecycle.html'),
      inFolder('/architecture/circuit-breaker.html'),
    ]);
    expect(
      screen
        .getByRole('img', { name: /diagram of the webhook/i })
        .getAttribute('src'),
    ).toBe(inFolder('/system-overview.svg'));
  });

  it('starts the demo from an invite link', async () => {
    const { history } = renderAt(
      '/webhook-platform/try?invite=alice-code',
      combine(guestSignIn, new FakeDemoApi(), new FakeAboutApi()),
      { basePath: BASE },
    );

    await userEvent.click(
      await screen.findByRole('button', { name: 'Start the demo' }),
    );

    expect(await aboutHeading()).toBeDefined();
    expect(history.location.pathname).toBe('/webhook-platform/about');
  });

  it('leads from page to page inside the folder, signed in', async () => {
    storeSession('guest-1', { guest: true });
    const { history } = renderAt(
      '/webhook-platform/about',
      combine(new FakeAboutApi(), new FakeDemoApi()),
      { basePath: BASE },
    );
    expect(await aboutHeading()).toBeDefined();

    const nav = within(await screen.findByRole('navigation', { name: 'Main' }));
    await userEvent.click(nav.getByRole('link', { name: 'Demo' }));

    expect(
      await screen.findByRole('button', { name: 'Run scene 1' }),
    ).toBeDefined();
    expect(history.location.pathname).toBe('/webhook-platform/demo');
  });
});
