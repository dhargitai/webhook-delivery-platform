import type { VizEvent } from '../contract/viz-event.js';
import { StoryRunner } from '../simulator/story-runner.js';
import type { OpenStory } from '../sources/event-source.js';

/** The simulated source without its worker, which jsdom does not have. */
export const openInPageSource: OpenStory = (options) => {
  const runner = new StoryRunner({ ...options, startedAt: performance.now() });
  const listeners = new Set<(batch: VizEvent[]) => void>();
  const timer = setInterval(() => {
    const batch = runner.tick(performance.now());
    if (batch.length === 0) return;
    for (const listener of listeners) listener(batch);
  }, 100);

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    send: (command) => runner.handle(command),
    close: () => clearInterval(timer),
  };
};
