import type { VizEvent } from '../contract/viz-event.js';
import type { OpenStory, StoryTime } from './event-source.js';

/** Something outside React that keeps up with the story, such as the scene. */
export interface StoryFollower {
  add?(batch: readonly VizEvent[]): void;
  /** The source tells its time, about 10 times a second. */
  setTime?(time: StoryTime): void;
  /** Another story starts, from nothing. */
  reset(): void;
}

/**
 * Opens stories as `open` does, and lets `follower` see their events too. So
 * the page stays in charge of which story plays, while the scene follows it
 * without a single event passing through React.
 */
export function followStory(
  open: OpenStory,
  follower: StoryFollower,
): OpenStory {
  return (options) => {
    follower.reset();
    const source = open(options);
    const unfollow = source.subscribe((batch) => follower.add?.(batch));
    const unfollowTime = source.followTime((time) => follower.setTime?.(time));
    return {
      subscribe: (listener) => source.subscribe(listener),
      followTime: (listener) => source.followTime(listener),
      send: (command) => source.send(command),
      close: () => {
        unfollow();
        unfollowTime();
        source.close();
      },
    };
  };
}
