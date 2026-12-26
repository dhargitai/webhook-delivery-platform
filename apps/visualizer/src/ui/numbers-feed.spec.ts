import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CapsuleLeg } from '../engine/journeys.js';
import { PlaybackClock } from '../playback/playback-clock.js';
import { StoryNumbers } from '../playback/story-numbers.js';
import { feedNumbers } from './numbers-feed.js';
import { createStore } from './store.js';
import { storyStarted } from './story-started.js';

const DROP: CapsuleLeg = {
  kind: 'drop',
  startMs: 0,
  durationMs: 0,
  endpointId: 'kitchen',
  look: { status: 'capsuleDead', failures: 8 },
  tube: 'a tube',
  from: 0,
  to: 1,
};

function setUp() {
  const store = createStore();
  const numbers = new StoryNumbers(30_000);
  const feed = feedNumbers({
    store,
    numbers,
    playback: new PlaybackClock(),
    everyMs: 500,
  });
  return {
    store,
    numbers,
    feed,
    dead: () => store.getState().numbers.all.dead,
  };
}

describe('feedNumbers', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('passes the numbers on at its own pace, not when they change', () => {
    const { numbers, feed, dead } = setUp();
    numbers.begin('a', DROP);

    vi.advanceTimersByTime(499);
    expect(dead()).toBe(0);
    vi.advanceTimersByTime(1);
    expect(dead()).toBe(1);

    numbers.begin('b', DROP);
    vi.advanceTimersByTime(500);
    expect(dead()).toBe(2);
    feed.stop();
  });

  it('clears the numbers at once when another story starts', () => {
    const { store, numbers, feed, dead } = setUp();
    numbers.begin('a', DROP);
    vi.advanceTimersByTime(500);
    expect(store.getState().numbers.byEndpoint['kitchen']?.dead).toBe(1);

    store.dispatch(storyStarted());

    expect(dead()).toBe(0);
    expect(store.getState().numbers.byEndpoint).toEqual({});
    feed.stop();
  });

  it('is quiet once it is stopped', () => {
    const { numbers, feed, dead } = setUp();
    feed.stop();
    numbers.begin('a', DROP);

    vi.advanceTimersByTime(5_000);

    expect(dead()).toBe(0);
  });
});
