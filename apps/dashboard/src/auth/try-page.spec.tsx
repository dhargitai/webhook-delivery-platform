import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import {
  combine,
  FakeAboutApi,
  FakeDemoApi,
  type Handler,
  json,
  problem,
  renderAt,
  SESSION_KEY,
  storeSession,
  tokenFor,
} from '../testing/dashboard-harness.js';

/** The guest sign-in route, answering with `respond`, and what it was sent. */
function guestApi(respond: () => Response) {
  const invites: unknown[] = [];
  const handler: Handler = (request) => {
    if (request.method !== 'POST' || request.path !== '/v1/auth/guests') {
      return undefined;
    }
    invites.push(request.body);
    return respond();
  };
  return { handler, invites };
}

const signedInGuest = () =>
  json(201, {
    access_token: tokenFor('guest-1'),
    token_type: 'Bearer',
    expires_in: 3600,
  });

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
});

describe('the invite page', () => {
  it('signs the visitor in as a fresh guest and opens the About page', async () => {
    const guests = guestApi(signedInGuest);
    const { history } = renderAt(
      '/try?invite=alice-code',
      combine(guests, new FakeDemoApi(), new FakeAboutApi()),
    );

    await userEvent.click(
      await screen.findByRole('button', { name: 'Start the demo' }),
    );

    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'About this project',
      }),
    ).toBeDefined();
    expect(history.location.pathname).toBe('/about');
    expect(guests.invites).toEqual([{ invite: 'alice-code' }]);
    expect(
      JSON.parse(window.sessionStorage.getItem(SESSION_KEY) ?? '{}'),
    ).toMatchObject({ guest: true });
  });

  it.each([
    [problem(403, 'Forbidden'), 'This invite link is not valid.'],
    [
      new Response(JSON.stringify({ title: 'x', status: 503 }), {
        status: 503,
        headers: { 'retry-after': '120' },
      }),
      'The demo is full right now. Try again in about 2 minutes.',
    ],
    [problem(404, 'Not Found'), "The demo isn't available here."],
    [
      problem(500, 'Internal Server Error'),
      'Could not start the demo, try again.',
    ],
  ])('explains a refusal', async (response, message) => {
    renderAt('/try?invite=alice-code', combine(guestApi(() => response)));

    await userEvent.click(
      await screen.findByRole('button', { name: 'Start the demo' }),
    );

    expect(await screen.findByText(message)).toBeDefined();
  });

  it('says so when the link carries no invite', async () => {
    renderAt('/try', combine(guestApi(signedInGuest)));

    expect(
      await screen.findByText(
        'This invite link is incomplete. Open the whole link you were sent.',
      ),
    ).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Start the demo' })).toBeNull();
  });

  it('goes straight to the About page for a guest already signed in', async () => {
    storeSession('guest-1', { guest: true });

    const { history } = renderAt(
      '/try?invite=alice-code',
      combine(new FakeDemoApi(), new FakeAboutApi()),
    );

    await waitFor(() => expect(history.location.pathname).toBe('/about'));
  });

  it('starts a fresh guest session from an invite opened by a signed-in tenant user', async () => {
    storeSession('tenant-a');
    const guests = guestApi(signedInGuest);
    const { history } = renderAt(
      '/try?invite=alice-code',
      combine(guests, new FakeDemoApi(), new FakeAboutApi()),
    );

    await userEvent.click(
      await screen.findByRole('button', { name: 'Start the demo' }),
    );

    await waitFor(() => expect(history.location.pathname).toBe('/about'));
    expect(guests.invites).toEqual([{ invite: 'alice-code' }]);
    expect(
      JSON.parse(window.sessionStorage.getItem(SESSION_KEY) ?? '{}'),
    ).toMatchObject({ guest: true });
  });
});
