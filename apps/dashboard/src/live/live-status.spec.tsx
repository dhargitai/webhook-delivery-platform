import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../root.js';
import type { ConnectLive, LiveEvent, LiveSocket } from './live-connection.js';

const config = { apiUrl: 'http://api.test', gatewayUrl: 'http://gateway.test' };
const SESSION_KEY = 'wdp.session';

/** A socket the test drives, standing in for Socket.IO's client. */
class FakeLiveSocket implements LiveSocket {
  active = true;
  closed = false;
  private readonly listeners = new Map<LiveEvent, (() => void)[]>();

  constructor(
    readonly url: string,
    readonly token: string,
  ) {}

  on(event: LiveEvent, listener: () => void): void {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
  }

  onAttempts(): void {}

  close(): void {
    this.closed = true;
    this.active = false;
  }

  /** Fires an event as the client would, with `active` as it would be then. */
  fire(event: LiveEvent, { active = this.active } = {}): void {
    this.active = active;
    act(() => {
      for (const listener of this.listeners.get(event) ?? []) listener();
    });
  }
}

/** Records every socket the dashboard opens. */
function fakeConnectLive() {
  const sockets: FakeLiveSocket[] = [];
  const connectLive: ConnectLive = (url, token) => {
    const socket = new FakeLiveSocket(url, token);
    sockets.push(socket);
    return socket;
  };
  /** The socket open now; fails if there is not exactly one. */
  const open = () => {
    const live = sockets.filter((socket) => !socket.closed);
    expect(live).toHaveLength(1);
    return live[0] as FakeLiveSocket;
  };
  return { connectLive, sockets, open };
}

const noFetch: typeof globalThis.fetch = () =>
  Promise.reject(new Error('no request expected'));

function storeSession(token: string, expiresAt: number): void {
  window.sessionStorage.setItem(
    SESSION_KEY,
    JSON.stringify({ token, expiresAt }),
  );
}

const status = () => screen.getByText(/^Live: /).textContent;

describe('the live connection indicator', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('connects to the gateway with the session token once signed in', () => {
    storeSession('the-token', Date.now() + 60_000);
    const live = fakeConnectLive();

    render(
      <Root config={config} fetch={noFetch} connectLive={live.connectLive} />,
    );

    const socket = live.open();
    expect(socket.url).toBe('http://gateway.test');
    expect(socket.token).toBe('the-token');
    expect(status()).toBe('Live: connecting');
  });

  it('shows connected once the gateway admits the socket', () => {
    storeSession('the-token', Date.now() + 60_000);
    const live = fakeConnectLive();
    render(
      <Root config={config} fetch={noFetch} connectLive={live.connectLive} />,
    );

    live.open().fire('connect');

    expect(status()).toBe('Live: connected');
  });

  it('shows disconnected while the client retries, then connected again', () => {
    storeSession('the-token', Date.now() + 60_000);
    const live = fakeConnectLive();
    render(
      <Root config={config} fetch={noFetch} connectLive={live.connectLive} />,
    );
    const socket = live.open();
    socket.fire('connect');

    socket.fire('disconnect', { active: true });
    expect(status()).toBe('Live: disconnected');

    socket.fire('connect_error', { active: true });
    expect(status()).toBe('Live: disconnected');

    socket.fire('connect');
    expect(status()).toBe('Live: connected');
  });

  it('shows refused when the gateway rejects the handshake', () => {
    storeSession('the-token', Date.now() + 60_000);
    const live = fakeConnectLive();
    render(
      <Root config={config} fetch={noFetch} connectLive={live.connectLive} />,
    );

    // A middleware refusal is not retried, so the client is no longer active.
    live.open().fire('connect_error', { active: false });

    expect(status()).toBe('Live: refused');
  });

  it('closes the socket on sign-out', async () => {
    storeSession('the-token', Date.now() + 60_000);
    const live = fakeConnectLive();
    const user = userEvent.setup();
    render(
      <Root config={config} fetch={noFetch} connectLive={live.connectLive} />,
    );
    const socket = live.open();

    await user.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(socket.closed).toBe(true);
  });

  it('closes the socket when the token expires', () => {
    vi.useFakeTimers();
    storeSession('the-token', Date.now() + 5_000);
    const live = fakeConnectLive();
    render(
      <Root config={config} fetch={noFetch} connectLive={live.connectLive} />,
    );
    const socket = live.open();

    act(() => {
      vi.advanceTimersByTime(5_000);
    });

    expect(socket.closed).toBe(true);
  });

  it('opens no socket while signed out', () => {
    const live = fakeConnectLive();

    render(
      <Root config={config} fetch={noFetch} connectLive={live.connectLive} />,
    );

    expect(live.sockets).toHaveLength(0);
  });
});
