import type { PlaybackClock } from '../playback/playback-clock.js';
import type { OpenStory } from '../sources/event-source.js';
import type { UiStore } from './store.js';

/**
 * Opens stories as `open` does, and stops and starts them as the visitor asks.
 * The page may ask for a speed at any time; while paused, that has to wait.
 */
export function pauseStory(
  open: OpenStory,
  {
    store,
    playback,
  }: {
    store: Pick<UiStore, 'getState' | 'subscribe'>;
    playback: PlaybackClock;
  },
): OpenStory {
  return (options) => {
    const source = open(options);
    let speed = 1;
    let { isPaused } = store.getState();
    const unsubscribe = store.subscribe(() => {
      const before = isPaused;
      ({ isPaused } = store.getState());
      if (isPaused === before) return;
      // At once for the scene. The source hears of it a little later.
      playback.isHeld = isPaused;
      source.send({ type: 'setSpeed', speed: isPaused ? 0 : speed });
    });
    return {
      subscribe: (listener) => source.subscribe(listener),
      followTime: (listener) => source.followTime(listener),
      send: (command) => {
        if (command.type === 'setSpeed') {
          speed = command.speed;
          if (isPaused) return;
        }
        source.send(command);
      },
      close: () => {
        unsubscribe();
        // Or the next story would stand still.
        if (isPaused) playback.isHeld = false;
        source.close();
      },
    };
  };
}
