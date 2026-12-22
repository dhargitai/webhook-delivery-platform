import type { VizEvent } from '../contract/viz-event.js';
import type { StoryCommand } from '../simulator/story-runner.js';

/**
 * Where the page gets its events. It cannot tell a simulated story from a live
 * feed or a recording, so each can stand in for another. (`Viz`, because the
 * browser already has an `EventSource`.)
 */
export interface VizEventSource {
  /** Calls `listener` with each batch, in order, until the returned function is called. */
  subscribe(listener: (batch: VizEvent[]) => void): () => void;
  /** Ends it for good and frees what it holds. */
  close(): void;
}

/** A source whose story the viewer can change, which a live feed's is not. */
export interface StorySource extends VizEventSource {
  send(command: StoryCommand): void;
}

export interface StoryOptions {
  /** A whole number: the same one always tells the same story. */
  seed: number;
  /** Divides every retry wait. */
  timeScale: number;
}

export type OpenStory = (options: StoryOptions) => StorySource;
