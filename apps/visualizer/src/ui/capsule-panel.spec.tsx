import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CapsuleEvent } from '../engine/capsule-moves.js';
import { CapsuleHistories } from '../playback/capsule-histories.js';
import { PlaybackClock } from '../playback/playback-clock.js';
import { feedCapsule } from './capsule-feed.js';
import { CapsulePanel } from './capsule-panel.js';
import {
  capsuleSelected,
  elsewhereClicked,
  endpointSelected,
} from './selection-slice.js';
import { createStore } from './store.js';

const REF = {
  v: 1,
  seq: 0,
  deliveryId: 'dlv-1',
  eventId: 'evt-1',
  tenantId: 'bakery',
  endpointId: 'bakery-accounts',
} as const;

function setUp() {
  const store = createStore();
  const histories = new CapsuleHistories();
  const playback = new PlaybackClock();
  const feed = feedCapsule({ store, histories, playback, everyMs: 100 });
  render(
    <Provider store={store}>
      <CapsulePanel />
    </Provider>,
  );
  histories.add([
    {
      v: 1,
      seq: 0,
      type: 'event.published',
      at: 0,
      eventId: 'evt-1',
      tenantId: 'bakery',
      eventType: 'order.paid',
    },
  ]);
  return {
    store,
    histories,
    feed,
    reach: (event: CapsuleEvent) => histories.reached('a', event),
    dispatch: (action: Parameters<typeof store.dispatch>[0]) =>
      act(() => {
        store.dispatch(action);
      }),
    /** The scene is at this time of the story, and the page has caught up. */
    showAt: (now: number) =>
      act(() => {
        playback.reset();
        playback.setTime({ now: now + 5_000, speed: 1 });
        // Off by more than a second, so it jumps to 150 ms behind the source.
        playback.setTime({ now: now + 150, speed: 1 });
        playback.advance(0);
        vi.advanceTimersByTime(100);
      }),
  };
}

const failed = (attempt: number, how: object) =>
  ({
    ...REF,
    type: 'attempt.failed',
    at: 5_000,
    attempt,
    latencyMs: 0,
    ...how,
  }) as CapsuleEvent;

const panel = () => screen.queryByRole('complementary');
const inPanel = () => within(screen.getByRole('complementary'));
const lines = () =>
  inPanel()
    .queryAllByRole('listitem')
    .map((line) => line.textContent);

describe('CapsulePanel', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('shows at once all that has happened to a capsule chosen late', () => {
    const { reach, dispatch } = setUp();
    reach({ ...REF, type: 'delivery.created', at: 50 });
    reach(failed(1, { reason: 'http_error', status: 503, latencyMs: 140 }));
    reach(failed(2, { reason: 'network_error', latencyMs: 5 }));
    reach(failed(3, { reason: 'circuit_open' }));
    expect(panel()).toBeNull();

    dispatch(capsuleSelected('a'));

    expect(inPanel().getByRole('heading').textContent).toBe('order.paid');
    expect(inPanel().getByText('from Bakery to Bakery Accounts')).toBeDefined();
    expect(lines()).toEqual([
      'HTTP 503, 140 ms',
      'No answer, 5 ms',
      'Not sent, circuit open',
    ]);
  });

  it('counts down to the next attempt, by the time that the scene shows', () => {
    const { reach, dispatch, showAt } = setUp();
    reach({ ...REF, type: 'delivery.created', at: 50 });
    reach({
      ...REF,
      type: 'retry.scheduled',
      at: 5_000,
      nextAttempt: 2,
      delayMs: 3_500,
      tier: 0,
    });
    dispatch(capsuleSelected('a'));

    showAt(6_100);
    expect(inPanel().getByText('Waiting, attempt 2 in 2.4 s')).toBeDefined();
    showAt(7_100);
    expect(inPanel().getByText('Waiting, attempt 2 in 1.4 s')).toBeDefined();
    // It may leave the loop a little late.
    showAt(8_900);
    expect(inPanel().getByText('Waiting, attempt 2 in 0.0 s')).toBeDefined();
  });

  it('stays with the ending until it is closed', () => {
    const { reach, dispatch, histories, showAt, store } = setUp();
    reach({ ...REF, type: 'delivery.created', at: 50 });
    dispatch(capsuleSelected('a'));
    expect(inPanel().getByText('On its way, attempt 1')).toBeDefined();
    reach({
      ...REF,
      type: 'attempt.succeeded',
      at: 5_000,
      attempt: 1,
      status: 200,
      latencyMs: 90,
    });
    histories.end('a');
    showAt(6_000);
    dispatch(elsewhereClicked());

    expect(inPanel().getByText('Delivered at attempt 1')).toBeDefined();
    expect(lines()).toEqual(['HTTP 200, 90 ms']);

    fireEvent.click(inPanel().getByRole('button', { name: 'Close' }));
    expect(panel()).toBeNull();
    expect(store.getState().selection).toBeNull();
  });

  it('says when the platform gave up', () => {
    const { reach, dispatch } = setUp();
    reach({ ...REF, type: 'delivery.created', at: 50 });
    reach({ ...REF, type: 'delivery.dead_lettered', at: 90, attempts: 8 });
    dispatch(capsuleSelected('a'));

    expect(inPanel().getByText('Gave up after 8 attempts')).toBeDefined();
  });

  it('makes way for the details of an endpoint, and closes with Escape', () => {
    const { reach, dispatch } = setUp();
    reach({ ...REF, type: 'delivery.created', at: 50 });
    dispatch(capsuleSelected('a'));
    dispatch(endpointSelected('bakery-kitchen'));
    expect(panel()).toBeNull();

    dispatch(capsuleSelected('a'));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(panel()).toBeNull();
  });
});
