import { describe, expect, it } from 'vitest';
import type { VizEvent } from '../contract/viz-event.js';
import type { OpenStory } from './event-source.js';
import { followStory } from './follow-story.js';

const EVENT: VizEvent = {
  v: 1,
  seq: 0,
  at: 0,
  type: 'circuit.changed',
  endpointId: 'kitchen',
  state: 'open',
};

/** A source that sends a batch when told to. */
function manualSource() {
  const listeners = new Set<(batch: VizEvent[]) => void>();
  const open: OpenStory = () => ({
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    send: () => {},
    close: () => {},
  });
  const emit = (batch: VizEvent[]) => {
    for (const listener of listeners) listener(batch);
  };
  return { open, emit };
}

describe('followStory', () => {
  it('gives the follower the events the page gets, and a fresh start with each story', () => {
    const { open, emit } = manualSource();
    const seen: string[] = [];
    const follow = followStory(open, {
      reset: () => seen.push('reset'),
      add: (batch) => seen.push(`${batch.length} to the scene`),
    });

    const first = follow({ seed: 1, timeScale: 1 });
    first.subscribe((batch) => seen.push(`${batch.length} to the page`));
    emit([EVENT]);
    first.close();
    // Late, from a story that is over: it must not reach the next one.
    emit([EVENT, EVENT]);
    follow({ seed: 2, timeScale: 1 });

    expect(seen).toEqual([
      'reset',
      '1 to the scene',
      '1 to the page',
      '2 to the page',
      'reset',
    ]);
  });
});
