import type { Captions } from '../playback/captions.js';
import { captionChanged } from './caption-slice.js';
import type { UiStore } from './store.js';

/**
 * Connects the captions to the page: tells them what the visitor breaks and
 * repairs, and puts the one to show into the store.
 */
export function feedCaptions({
  store,
  captions,
  everyMs,
}: {
  store: UiStore;
  captions: Captions;
  everyMs: number;
}): { stop(): void } {
  let { behaviours } = store.getState();
  const unsubscribe = store.subscribe(() => {
    const before = behaviours;
    behaviours = store.getState().behaviours;
    if (behaviours === before) return;
    for (const [endpointId, behaviour] of Object.entries(behaviours)) {
      if (behaviour !== before[endpointId]) {
        captions.behave(endpointId, behaviour);
      }
    }
  });
  const timer = setInterval(() => {
    // Else it would tell of something that is not to be seen yet.
    if (store.getState().isPaused) return;
    const caption = captions.read(performance.now());
    if (caption !== store.getState().caption) {
      store.dispatch(captionChanged(caption));
    }
  }, everyMs);
  return {
    stop: () => {
      unsubscribe();
      clearInterval(timer);
    },
  };
}
