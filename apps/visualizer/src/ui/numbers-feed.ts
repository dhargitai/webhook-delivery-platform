import type { PlaybackClock } from '../playback/playback-clock.js';
import { NO_NUMBERS, type StoryNumbers } from '../playback/story-numbers.js';
import type { StoryFollower } from '../sources/follow-story.js';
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
}): StoryFollower & { stop(): void } {
  const timer = setInterval(
    () => store.dispatch(numbersRead(numbers.read(playback.now))),
    everyMs,
  );
  return {
    // Without waiting for the timer: the old story's numbers are not its own.
    reset: () => {
      store.dispatch(numbersRead(NO_NUMBERS));
    },
    stop: () => clearInterval(timer),
  };
}
