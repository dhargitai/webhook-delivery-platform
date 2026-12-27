import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VizEvent } from '../contract/viz-event.js';
import { PlaybackClock } from '../playback/playback-clock.js';
import { followStory } from '../sources/follow-story.js';
import { openInPageSource } from '../testing/in-page-source.js';
import { pauseToggled } from './pause-slice.js';
import { pauseStory } from './pause-story.js';
import { createStore } from './store.js';
import { storyStarted } from './story-started.js';

const STORY = { seed: 1, timeScale: 4_000 };

function setUp() {
  const store = createStore();
  const playback = new PlaybackClock();
  const openStory = [
    playback,
    { reset: () => store.dispatch(storyStarted()) },
  ].reduce(followStory, pauseStory(openInPageSource, { store, playback }));
  const pass = (ms: number) => {
    for (let passed = 0; passed < ms; passed += 20) {
      vi.advanceTimersByTime(20);
      playback.advance(20);
    }
  };
  return {
    store,
    openStory,
    pass,
    now: () => playback.now,
    toggle: () => store.dispatch(pauseToggled()),
    isPaused: () => store.getState().isPaused,
  };
}

describe('pauseStory', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('stops in that very moment, and goes on from there', () => {
    const { openStory, pass, now, toggle } = setUp();
    const story = openStory(STORY);
    const events: VizEvent[] = [];
    story.subscribe((batch) => events.push(...batch));
    pass(5_000);

    toggle();
    const stoppedAt = now();
    pass(200);
    const told = events.length;
    pass(60_000);
    expect(now()).toBe(stoppedAt);
    expect(events).toHaveLength(told);

    toggle();
    pass(1_000);
    expect(now()).toBeGreaterThan(stoppedAt + 500);
    expect(now()).toBeLessThan(stoppedAt + 1_500);
    story.close();
  });

  it('goes on at the speed that was asked for, also if asked while paused', () => {
    const { openStory, pass, now, toggle } = setUp();
    const story = openStory(STORY);
    toggle();
    story.send({ type: 'setSpeed', speed: 0.5 });
    pass(5_000);
    expect(now()).toBe(0);

    toggle();
    pass(2_000);
    const from = now();
    pass(10_000);

    expect((now() - from) / 10_000).toBeCloseTo(0.5, 1);
    story.close();
  });

  it('does not leave another story standing', () => {
    const { openStory, pass, now, toggle, isPaused } = setUp();
    const first = openStory(STORY);
    pass(1_000);
    toggle();
    first.close();

    const story = openStory({ ...STORY, seed: 2 });
    pass(3_000);

    expect(isPaused()).toBe(false);
    expect(now()).toBeGreaterThan(2_000);
    story.close();
  });
});
