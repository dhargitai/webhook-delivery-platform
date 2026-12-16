import { waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { signedOut } from '../auth/auth-slice.js';
import { SessionStorage } from '../auth/session-storage.js';
import { createStore } from '../store.js';
import {
  combine,
  config,
  endpointOf,
  eventIdOf,
  FakeAttemptApi,
  FakeReplayApi,
  fakeConnectLive,
  problem,
  tokenFor,
  type WireAttempt,
} from '../testing/dashboard-harness.js';
import {
  bulkReplayCancelled,
  bulkReplayRequested,
  MAX_BULK_REPLAYS,
} from './bulk-replay-slice.js';

const BILLING = endpointOf(1, '').id;
const SHIPPING = endpointOf(2, '').id;

/**
 * The store the dashboard runs on, signed in as `tenant-a`, against an
 * in-memory attempt log and replay route. Every wait the saga asks for is
 * recorded and over at once.
 */
function signedInStore() {
  const attempts = new FakeAttemptApi('tenant-a');
  const replays = new FakeReplayApi();
  const waits: number[] = [];
  const store = createStore(
    new SessionStorage(window.sessionStorage),
    { token: tokenFor('tenant-a'), expiresAt: Date.now() + 60_000 },
    {
      live: {
        connectLive: fakeConnectLive().connectLive,
        gatewayUrl: config.gatewayUrl,
      },
      api: {
        fetch: combine(attempts, replays),
        apiUrl: config.apiUrl,
        wait: (ms) => {
          waits.push(ms);
          return Promise.resolve();
        },
      },
    },
  );
  return { store, attempts, replays, waits };
}

/** A failed attempt of delivery `n`: its own event, to `endpointId`. */
const failedDelivery = (
  n: number,
  endpointId = BILLING,
): Partial<WireAttempt> => ({
  delivery_id: `delivery-${n}`,
  event_id: eventIdOf(n),
  endpoint_id: endpointId,
  status: 'failure',
  http_status: 503,
  error: 'http_error: HTTP 503',
});

/** Lets the saga run on as far as it would without the test. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe('the bulk replay saga', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it('replays each delivery whose latest attempt failed, once, and leaves one that later succeeded', async () => {
    const { store, attempts, replays } = signedInStore();
    attempts.seed(failedDelivery(1));
    attempts.seed(failedDelivery(2));
    attempts.seed({ ...failedDelivery(2), attempt_no: 2 });
    attempts.seed(failedDelivery(3, SHIPPING));
    attempts.seed({
      ...failedDelivery(3, SHIPPING),
      attempt_no: 2,
      status: 'success',
      http_status: 200,
      error: null,
    });

    store.dispatch(bulkReplayRequested({}));

    await waitFor(() => expect(store.getState().bulkReplay.phase).toBe('done'));
    expect(replays.replays).toEqual([
      { tenantId: 'tenant-a', eventId: eventIdOf(2), endpointId: BILLING },
      { tenantId: 'tenant-a', eventId: eventIdOf(1), endpointId: BILLING },
    ]);
    expect(store.getState().bulkReplay).toMatchObject({
      replayed: 2,
      capped: false,
      error: null,
    });
  });

  it('walks the whole log, page after page', async () => {
    const { store, attempts, replays } = signedInStore();
    for (let n = 1; n <= 250; n += 1) attempts.seed(failedDelivery(n));

    store.dispatch(bulkReplayRequested({}));

    await waitFor(() => expect(store.getState().bulkReplay.phase).toBe('done'));
    expect(attempts.requests.length).toBeGreaterThan(1);
    expect(new Set(replays.replays.map((r) => r.eventId)).size).toBe(250);
  });

  it('replays only what the filters narrow the log to, whatever the status', async () => {
    const { store, attempts, replays } = signedInStore();
    attempts.seed(failedDelivery(1, BILLING));
    attempts.seed(failedDelivery(2, SHIPPING));
    attempts.seed(failedDelivery(3, SHIPPING));

    store.dispatch(
      bulkReplayRequested({ endpointId: SHIPPING, eventId: eventIdOf(2) }),
    );

    await waitFor(() => expect(store.getState().bulkReplay.phase).toBe('done'));
    expect(replays.replays).toEqual([
      { tenantId: 'tenant-a', eventId: eventIdOf(2), endpointId: SHIPPING },
    ]);
    for (const query of attempts.queries()) {
      expect(query.get('endpoint_id')).toBe(SHIPPING);
      expect(query.get('event_id')).toBe(eventIdOf(2));
      expect(query.get('status')).toBeNull();
    }
  });

  it(`stops at ${MAX_BULK_REPLAYS} replays and says it did`, async () => {
    const { store, attempts, replays } = signedInStore();
    for (let n = 1; n <= MAX_BULK_REPLAYS + 1; n += 1) {
      attempts.seed(failedDelivery(n));
    }

    store.dispatch(bulkReplayRequested({}));

    await waitFor(() => expect(store.getState().bulkReplay.phase).toBe('done'));
    expect(replays.replays).toHaveLength(MAX_BULK_REPLAYS);
    expect(store.getState().bulkReplay).toMatchObject({
      replayed: MAX_BULK_REPLAYS,
      capped: true,
    });
  });

  it('waits out a rate limit as long as the API asks, then replays the same delivery', async () => {
    const { store, attempts, replays, waits } = signedInStore();
    attempts.seed(failedDelivery(1));
    attempts.seed(failedDelivery(2));
    const limited = problem(429, 'Too Many Requests');
    limited.headers.set('retry-after', '3');
    replays.failNext(limited);

    store.dispatch(bulkReplayRequested({}));

    await waitFor(() => expect(store.getState().bulkReplay.phase).toBe('done'));
    expect(waits).toEqual([3000]);
    expect(replays.replays.map((r) => r.eventId)).toEqual([
      eventIdOf(2),
      eventIdOf(2),
      eventIdOf(1),
    ]);
    expect(store.getState().bulkReplay.replayed).toBe(2);
  });

  it('stops at any other refusal, with its reason, and sends nothing more', async () => {
    const { store, attempts, replays } = signedInStore();
    attempts.seed(failedDelivery(1));
    attempts.seed(failedDelivery(2));
    attempts.seed(failedDelivery(3));
    replays.failNext(problem(404, 'Not Found', { detail: 'Event not found' }));

    store.dispatch(bulkReplayRequested({}));

    await waitFor(() =>
      expect(store.getState().bulkReplay.phase).toBe('failed'),
    );
    await settle();
    expect(replays.replays).toHaveLength(1);
    expect(store.getState().bulkReplay).toMatchObject({
      replayed: 0,
      error: 'Event not found',
    });
  });

  it('sends no further replay once cancelled', async () => {
    const { store, attempts, replays } = signedInStore();
    attempts.seed(failedDelivery(1));
    attempts.seed(failedDelivery(2));
    const release = replays.hold();

    store.dispatch(bulkReplayRequested({}));
    await waitFor(() => expect(replays.replays).toHaveLength(1));
    store.dispatch(bulkReplayCancelled());
    release();
    await settle();

    expect(replays.replays).toHaveLength(1);
    expect(store.getState().bulkReplay.phase).toBe('cancelled');
  });

  it('sends no further replay once the user signs out, and forgets the run', async () => {
    const { store, attempts, replays } = signedInStore();
    attempts.seed(failedDelivery(1));
    attempts.seed(failedDelivery(2));
    const release = replays.hold();

    store.dispatch(bulkReplayRequested({}));
    await waitFor(() => expect(replays.replays).toHaveLength(1));
    store.dispatch(signedOut());
    release();
    await settle();

    expect(replays.replays).toHaveLength(1);
    expect(store.getState().bulkReplay.phase).toBe('idle');
  });
});
