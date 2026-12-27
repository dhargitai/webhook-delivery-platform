import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Captions } from '../playback/captions.js';
import { allRepaired, somethingBroken } from './behaviours-slice.js';
import { feedCaptions } from './captions-feed.js';
import { pauseToggled } from './pause-slice.js';
import { createStore } from './store.js';
import { storyStarted } from './story-started.js';

function setUp() {
  const store = createStore();
  const captions = new Captions(1_000);
  const feed = feedCaptions({ store, captions, everyMs: 100 });
  return { store, captions, feed, shown: () => store.getState().caption.kind };
}

describe('feedCaptions', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('tells the captions what the visitor repairs, and shows what they say', () => {
    const { store, captions, feed, shown } = setUp();
    store.dispatch(somethingBroken());
    captions.circuit('bakery-accounts', 'open');
    vi.advanceTimersByTime(1_200);
    expect(shown()).toBe('opened');

    store.dispatch(allRepaired());
    vi.advanceTimersByTime(1_200);

    expect(shown()).toBe('repaired');
    feed.stop();
  });

  it('changes the store only for another caption', () => {
    const { store, feed } = setUp();
    vi.advanceTimersByTime(100);
    const onChange = vi.fn();
    store.subscribe(onChange);

    vi.advanceTimersByTime(5_000);

    expect(onChange).not.toHaveBeenCalled();
    feed.stop();
  });

  it('shows the first caption at once in another story', () => {
    const { store, captions, feed, shown } = setUp();
    captions.circuit('bakery-accounts', 'open');
    vi.advanceTimersByTime(1_200);
    expect(shown()).toBe('opened');

    captions.reset();
    store.dispatch(storyStarted());

    expect(shown()).toBe('start');
    feed.stop();
  });

  it('keeps the caption while the story is paused', () => {
    const { store, captions, feed, shown } = setUp();
    vi.advanceTimersByTime(1_200);
    captions.circuit('bakery-accounts', 'open');
    store.dispatch(pauseToggled());
    vi.advanceTimersByTime(10_000);
    expect(shown()).toBe('start');

    store.dispatch(pauseToggled());
    vi.advanceTimersByTime(200);

    expect(shown()).toBe('opened');
    feed.stop();
  });
});
