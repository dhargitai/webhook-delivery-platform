import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Root } from './root.js';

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

interface Call {
  url: string;
  method: string | undefined;
  body: unknown;
}

/** A fetch that records each call and answers with what `respond` builds. */
function fakeFetch(respond: () => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    calls.push({
      url,
      method: init?.method,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    return respond();
  };
  return { fetch, calls };
}

const json = (status: number, body: object, type = 'application/json') =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': type },
  });

const problem = (status: number, title: string) =>
  json(
    status,
    { type: 'about:blank', title, status },
    'application/problem+json',
  );

function storeSession(token: string, expiresAt: number): void {
  window.sessionStorage.setItem(
    SESSION_KEY,
    JSON.stringify({ token, expiresAt }),
  );
}

async function signIn(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Email'), 'admin@acme.local');
  await user.type(screen.getByLabelText('Password'), 'hunter2');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('signing in to the dashboard', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    // Any page but the About page, which is open to visitors signed out.
    window.history.replaceState(null, '', '/endpoints');
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('names the product above the sign-in heading', () => {
    render(
      <Root config={config} fetch={fakeFetch(() => json(500, {})).fetch} />,
    );

    const product = screen.getByText('Webhook Delivery Platform');
    const heading = screen.getByRole('heading', { name: 'Sign in' });
    expect(
      product.compareDocumentPosition(heading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('says it is signing in, and takes no second click, while the API answers', async () => {
    const { fetch, calls } = fakeFetch(() => new Promise<Response>(() => {}));
    const user = userEvent.setup();
    render(<Root config={config} fetch={fetch} />);

    await signIn(user);

    const pending = await screen.findByRole('button', { name: 'Signing in…' });
    expect(pending.hasAttribute('disabled')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('shows a refused sign-in as an alert', async () => {
    const { fetch } = fakeFetch(() => problem(401, 'Unauthorized'));
    const user = userEvent.setup();
    render(<Root config={config} fetch={fetch} />);

    await signIn(user);

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Invalid email or password',
    );
  });

  it('exchanges the email and password for a token and opens the shell', async () => {
    const token = tokenFor('tenant-a');
    const { fetch, calls } = fakeFetch(() =>
      json(201, {
        access_token: token,
        token_type: 'Bearer',
        expires_in: 3600,
      }),
    );
    const user = userEvent.setup();
    render(<Root config={config} fetch={fetch} />);

    await signIn(user);

    expect(
      await screen.findByText('Signed in to tenant tenant-a'),
    ).toBeDefined();
    // The shell then loads its first screen; the sign-in is the one call
    // to the token route.
    expect(
      calls.filter((call) => call.url === 'http://api.test/v1/auth/tokens'),
    ).toEqual([
      {
        url: 'http://api.test/v1/auth/tokens',
        method: 'POST',
        body: { email: 'admin@acme.local', password: 'hunter2' },
      },
    ]);
    const stored: unknown = JSON.parse(
      window.sessionStorage.getItem(SESSION_KEY) ?? 'null',
    );
    expect(stored).toEqual({ token, expiresAt: expect.any(Number) });
  });

  it('keeps the session for the hour the token lives', async () => {
    const before = Date.now();
    const { fetch } = fakeFetch(() =>
      json(201, {
        access_token: tokenFor('tenant-a'),
        token_type: 'Bearer',
        expires_in: 3600,
      }),
    );
    const user = userEvent.setup();
    render(<Root config={config} fetch={fetch} />);

    await signIn(user);
    await screen.findByText('Signed in to tenant tenant-a');

    const { expiresAt } = JSON.parse(
      window.sessionStorage.getItem(SESSION_KEY) ?? '{}',
    ) as { expiresAt: number };
    expect(expiresAt).toBeGreaterThanOrEqual(before + 3_600_000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 3_600_000);
  });

  it('says the credentials are wrong on a 401, and stays on the form', async () => {
    const { fetch } = fakeFetch(() => problem(401, 'Unauthorized'));
    const user = userEvent.setup();
    render(<Root config={config} fetch={fetch} />);

    await signIn(user);

    expect(await screen.findByText('Invalid email or password')).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeDefined();
    expect(window.sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it('says the sign-in failed on any other answer', async () => {
    const { fetch } = fakeFetch(() => problem(500, 'Internal Server Error'));
    const user = userEvent.setup();
    render(<Root config={config} fetch={fetch} />);

    await signIn(user);

    expect(await screen.findByText('Sign-in failed, try again')).toBeDefined();
    expect(window.sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it('says the sign-in failed when the API cannot be reached', async () => {
    const { fetch } = fakeFetch(() => {
      throw new TypeError('Failed to fetch');
    });
    const user = userEvent.setup();
    render(<Root config={config} fetch={fetch} />);

    await signIn(user);

    expect(await screen.findByText('Sign-in failed, try again')).toBeDefined();
  });

  it('opens on the shell after a reload while the session lasts', () => {
    storeSession(tokenFor('tenant-b'), Date.now() + 60_000);

    render(
      <Root config={config} fetch={fakeFetch(() => json(500, {})).fetch} />,
    );

    expect(screen.getByText('Signed in to tenant tenant-b')).toBeDefined();
  });

  it('opens on the form after a reload once the session has expired, and forgets it', () => {
    storeSession(tokenFor('tenant-b'), Date.now() - 1);

    render(
      <Root config={config} fetch={fakeFetch(() => json(500, {})).fetch} />,
    );

    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeDefined();
    expect(window.sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it('signs out when the token expires while the page is open', () => {
    vi.useFakeTimers();
    storeSession(tokenFor('tenant-b'), Date.now() + 5_000);
    render(
      <Root config={config} fetch={fakeFetch(() => json(500, {})).fetch} />,
    );
    expect(screen.getByText('Signed in to tenant tenant-b')).toBeDefined();

    act(() => {
      vi.advanceTimersByTime(4_999);
    });
    expect(screen.getByText('Signed in to tenant tenant-b')).toBeDefined();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeDefined();
    expect(window.sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it('signs out on request, and forgets the session', async () => {
    storeSession(tokenFor('tenant-b'), Date.now() + 60_000);
    const user = userEvent.setup();
    render(
      <Root config={config} fetch={fakeFetch(() => json(500, {})).fetch} />,
    );

    await user.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeDefined();
    expect(window.sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });
});
