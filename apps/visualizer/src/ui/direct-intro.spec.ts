import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CapsuleLeg } from '../engine/journeys.js';
import { Captions } from '../playback/captions.js';
import { PlaybackClock } from '../playback/playback-clock.js';
import { StoryNumbers } from '../playback/story-numbers.js';
import { StoryCapsules } from '../scene/story-capsules.js';
import { storyRoutes } from '../scene/story-routes.js';
import { followStory } from '../sources/follow-story.js';
import { openInPageSource } from '../testing/in-page-source.js';
import { CAPSULES } from '../tuning/capsules.js';
import { TUBES } from '../tuning/tubes.js';
import { directIntro } from './direct-intro.js';
import { introConfirmed, introSkipped } from './intro-slice.js';
import { sendBehaviours } from './send-behaviours.js';
import { createStore } from './store.js';

const FRAME_MS = 20;

/** The whole page but for React and the picture. */
function setUp({ intro = true } = {}) {
  const store = createStore({ intro });
  const playback = new PlaybackClock();
  const numbers = new StoryNumbers(30_000);
  const director = directIntro({
    store,
    captions: new Captions(0),
    playback,
    numbers,
    fast: 4,
    everyMs: FRAME_MS,
  });
  const legs: CapsuleLeg[] = [];
  const capsules = new StoryCapsules(
    1_000,
    storyRoutes({
      handle: TUBES.handle,
      speed: CAPSULES.speed,
      pull: CAPSULES.suction,
      kick: CAPSULES.kick,
      lineGap: CAPSULES.lineGap,
    }),
    undefined,
    {
      begin: (key, leg) => {
        numbers.begin(key, leg);
        director.begin(key, leg);
        legs.push(leg);
      },
      end: (key) => numbers.end(key),
    },
  );
  capsules.hide(director.hides);
  const openStory = [playback, capsules, numbers].reduce(
    followStory,
    sendBehaviours(director.open(openInPageSource), store),
  );
  const pass = (ms: number) => {
    for (let passed = 0; passed < ms; passed += FRAME_MS) {
      vi.advanceTimersByTime(FRAME_MS);
      playback.advance(FRAME_MS);
      capsules.update(playback.seconds);
    }
  };
  /** Presses the button, and tells what is seen up to the next card. */
  const confirm = () => {
    legs.length = 0;
    store.dispatch(introConfirmed());
    let ms = 0;
    let fastMs = 0;
    while (store.getState().intro.mode !== 'card' && ms < 60_000) {
      if (store.getState().intro.mode === 'fast') fastMs += 100;
      pass(100);
      ms += 100;
    }
    const seen = legs.map(({ kind, look }) => `${kind} ${look.failures}`);
    return { seen, ms, fastMs };
  };
  return {
    store,
    openStory,
    pass,
    confirm,
    legs,
    step: () => store.getState().intro.step,
    all: () => numbers.read(playback.now),
    now: () => playback.now,
  };
}

const STORY = { seed: 1, timeScale: 4_000 };

describe('directIntro', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('goes from card to card, and shows between them what they are about', () => {
    const { store, openStory, confirm, step, all, pass } = setUp();
    const story = openStory(STORY);
    expect(step()).toBe('welcome');
    expect(confirm().seen).toEqual([]);

    expect(step()).toBe('send');
    const sent = confirm().seen;
    expect(sent.filter((leg) => leg === 'accept 0')).toHaveLength(2);
    expect(sent.join()).not.toContain('bounce');

    expect(step()).toBe('problem');
    expect(confirm().seen).toEqual([
      'inbound 0',
      'deliver 0',
      'bounce 1',
      'toLoop 1',
      'circle 1',
    ]);

    expect(step()).toBe('again');
    const again = confirm();
    // The stripes add up in the loop. Only the last attempt goes out again.
    const stripes = again.seen.filter((leg) => leg.startsWith('circle'));
    expect([...new Set(stripes)]).toEqual(
      [2, 3, 4, 5, 6, 7].map((failures) => `circle ${failures}`),
    );
    expect(again.seen.slice(-3)).toEqual([
      'fromLoop 7',
      'deliver 7',
      'bounce 8',
    ]);
    expect(again.seen).toHaveLength(stripes.length + 3);
    expect(again.fastMs).toBeGreaterThan(5_000);
    expect(again.ms).toBeLessThan(13_000);
    expect(all().dead).toBe(0);

    expect(step()).toBe('dead');
    expect(confirm().seen).toEqual(['drop 8']);
    expect(all().dead).toBe(1);

    expect(step()).toBe('traffic');
    // The one that was broken on purpose says nothing about the real traffic.
    expect(all().successRate).toBeNull();
    store.dispatch(introConfirmed());
    pass(5_000);
    expect(all().successRate).toBe(1);
    pass(35_000);
    expect(step()).toBeNull();
    expect(all().deliveredPerSecond).toBeGreaterThan(2);
    // The same story, and nothing is broken any more.
    expect(all().dead).toBe(1);
    expect(all().waiting).toBe(0);
    story.close();
  });

  it('stands still behind every card, for as long as it takes to read', () => {
    const { openStory, confirm, pass, now, legs, step } = setUp();
    const story = openStory(STORY);
    // As the page does for the speed that is chosen in it.
    story.send({ type: 'setSpeed', speed: 1 });
    pass(2_000);
    expect(now()).toBe(0);

    for (const card of ['send', 'problem', 'again', 'dead', 'traffic']) {
      confirm();
      expect(step()).toBe(card);
      legs.length = 0;
      const before = now();
      pass(60_000);
      expect(now()).toBe(before);
      expect(legs).toEqual([]);
    }
    story.close();
  });

  it('gives a visitor who skips it an ordinary story, with nothing broken', () => {
    const { store, openStory, confirm, pass, step, all } = setUp();
    const intro = openStory(STORY);
    confirm();
    confirm();
    confirm();
    store.dispatch(introSkipped());
    intro.close();

    const story = openStory(STORY);
    pass(40_000);

    expect(step()).toBeNull();
    expect(all().deliveredPerSecond).toBeGreaterThan(2);
    expect(all().successRate).toBe(1);
    story.close();
  });

  it('begins with the first card again when its story starts over', () => {
    const { store, openStory, confirm, step } = setUp();
    const first = openStory(STORY);
    confirm();
    confirm();
    confirm();
    first.close();

    const story = openStory({ ...STORY, seed: 2 });

    expect(step()).toBe('welcome');
    expect(store.getState().behaviours['bakery-accounts']).toBe('healthy');
    story.close();
  });

  it('goes on at the speed that the page asked for', () => {
    const { store, openStory, confirm, pass, now } = setUp();
    const story = openStory(STORY);
    story.send({ type: 'setSpeed', speed: 0.5 });
    for (let card = 0; card < 5; card++) confirm();
    store.dispatch(introConfirmed());
    pass(2_000);
    const before = now();

    pass(10_000);

    expect((now() - before) / 10_000).toBeCloseTo(0.5, 1);
    story.close();
  });

  it('does not play when the page starts without it', () => {
    const { openStory, pass, step, all } = setUp({ intro: false });
    const story = openStory(STORY);
    pass(20_000);

    expect(step()).toBeNull();
    expect(all().deliveredPerSecond).toBeGreaterThan(2);
    story.close();
  });
});
