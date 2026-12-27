import type { CapsuleHistories } from '../playback/capsule-histories.js';
import type { PlaybackClock } from '../playback/playback-clock.js';
import { type CapsuleDetails, capsuleRead } from './capsule-slice.js';
import { chosenId } from './selection-slice.js';
import type { UiStore } from './store.js';

/**
 * Copies what has happened to the chosen capsule into the store, and nothing of
 * the others: at once when it is chosen, and after that when there is something
 * else to read.
 */
export function feedCapsule({
  store,
  histories,
  playback,
  everyMs,
}: {
  store: Pick<UiStore, 'dispatch' | 'getState' | 'subscribe'>;
  histories: CapsuleHistories;
  playback: PlaybackClock;
  everyMs: number;
}): { stop(): void } {
  const read = (): CapsuleDetails | null => {
    const { watched } = histories;
    const history = watched === null ? undefined : histories.of(watched);
    if (history === undefined) return null;
    const { now } = history;
    const leftMs = now.is === 'waiting' ? now.untilMs - playback.now : 0;
    return { history, tenthsLeft: Math.max(0, Math.round(leftMs / 100)) };
  };
  const feed = () => {
    const before = store.getState().capsule;
    const details = read();
    if (
      details?.history === before?.history &&
      details?.tenthsLeft === before?.tenthsLeft
    ) {
      return;
    }
    store.dispatch(capsuleRead(details));
  };
  const unsubscribe = store.subscribe(() => {
    const key = chosenId(store.getState().selection, 'capsule');
    if (key === histories.watched) return;
    histories.watched = key;
    feed();
  });
  const timer = setInterval(feed, everyMs);
  return {
    stop: () => {
      unsubscribe();
      clearInterval(timer);
    },
  };
}
