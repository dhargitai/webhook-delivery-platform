import type { PlaybackClock } from '../playback/playback-clock.js';
import type { StoryNumbers } from '../playback/story-numbers.js';
import { numbersRead } from './numbers-slice.js';
import type { UiStore } from './store.js';

/**
 * Where the fast side of the page meets the slow one. The scene changes its
 * numbers with every capsule; this copies them into the store every now and
 * then, as they are at the moment that the scene shows.
 */
export function feedNumbers({
  store,
  numbers,
  playback,
  everyMs,
}: {
  store: Pick<UiStore, 'dispatch'>;
  numbers: StoryNumbers;
  playback: PlaybackClock;
  everyMs: number;
}): { stop(): void } {
  const timer = setInterval(
    () =>
      store.dispatch(
        numbersRead({
          all: numbers.read(playback.now),
          byEndpoint: numbers.readByEndpoint(playback.now),
        }),
      ),
    everyMs,
  );
  return { stop: () => clearInterval(timer) };
}
