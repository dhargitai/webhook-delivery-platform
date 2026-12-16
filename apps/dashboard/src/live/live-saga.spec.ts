import { beforeEach, describe, expect, it } from 'vitest';
import type { Attempt } from '../attempts/attempts-api.js';
import { signedOut } from '../auth/auth-slice.js';
import { SessionStorage } from '../auth/session-storage.js';
import { createStore } from '../store.js';
import { fakeConnectLive } from '../testing/dashboard-harness.js';

/** The store the dashboard runs on, signed in, with a socket the test drives. */
function signedInStore() {
  const live = fakeConnectLive();
  const store = createStore(
    new SessionStorage(window.sessionStorage),
    { token: 'the-token', expiresAt: Date.now() + 60_000 },
    {
      live: {
        connectLive: live.connectLive,
        gatewayUrl: 'http://gateway.test',
      },
      api: { fetch: globalThis.fetch, apiUrl: 'http://api.test' },
    },
  );
  return { store, socket: live.open(), live };
}

/** An attempt whose time is `n` seconds after a fixed start. */
const attemptAt = (n: number): Attempt => ({
  id: `attempt-${n}`,
  endpointId: 'endpoint-1',
  eventId: `event-${n}`,
  deliveryId: `delivery-${n}`,
  attemptNo: 1,
  ts: new Date(Date.UTC(2026, 11, 16, 10, 0, n)),
  status: 'success',
  httpStatus: 200,
  latencyMs: 12,
  responseSnippet: null,
  error: null,
  replayId: null,
});

describe('the live saga, between the gateway and the store', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it('keeps each arriving attempt pending, its time as epoch milliseconds', () => {
    const { store, socket } = signedInStore();

    socket.push([attemptAt(1)]);

    expect(store.getState().live.pending).toEqual([
      { ...attemptAt(1), ts: Date.UTC(2026, 11, 16, 10, 0, 1) },
    ]);
  });

  it('keeps an attempt that arrives twice pending once', () => {
    const { store, socket } = signedInStore();

    socket.push([attemptAt(1), attemptAt(2)]);
    socket.push([attemptAt(2)]);

    expect(store.getState().live.pending.map((a) => a.id)).toEqual([
      'attempt-1',
      'attempt-2',
    ]);
  });

  it('keeps the newest 1000 and says more arrived', () => {
    const { store, socket } = signedInStore();
    expect(store.getState().live.overflowed).toBe(false);

    // Out of order, as batches can be: the oldest is not the first to arrive.
    socket.push(Array.from({ length: 1000 }, (_, i) => attemptAt(i + 1)));
    socket.push([attemptAt(0)]);
    socket.push([attemptAt(1001)]);

    const pending = store.getState().live.pending;
    expect(pending).toHaveLength(1000);
    const ids = new Set(pending.map((a) => a.id));
    expect(ids.has('attempt-0')).toBe(false);
    expect(ids.has('attempt-1')).toBe(false);
    expect(ids.has('attempt-1001')).toBe(true);
    expect(store.getState().live.overflowed).toBe(true);
  });

  it('forgets every pending attempt and any gap on sign-out', () => {
    const { store, socket } = signedInStore();
    socket.fire('connect');
    socket.fire('disconnect');
    socket.fire('connect');
    socket.push(Array.from({ length: 1001 }, (_, i) => attemptAt(i)));

    store.dispatch(signedOut());

    expect(store.getState().live).toMatchObject({
      pending: [],
      overflowed: false,
      gap: false,
    });
  });

  it('marks a gap when the socket reconnects, not when it first connects', () => {
    const { store, socket } = signedInStore();

    socket.fire('connect');
    expect(store.getState().live.gap).toBe(false);

    socket.fire('disconnect');
    socket.fire('connect_error', { active: true });
    socket.fire('connect');
    expect(store.getState().live.gap).toBe(true);
  });
});
