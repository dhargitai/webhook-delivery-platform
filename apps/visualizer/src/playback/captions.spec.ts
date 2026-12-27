import { describe, expect, it } from 'vitest';
import type { CapsuleLeg, DrawnMove } from '../engine/journeys.js';
import { Captions } from './captions.js';

const LEAST_MS = 4_000;
const KITCHEN = 'kitchen';

/** Captions that hear of the story by hand, at a time set by hand. */
function tell() {
  const captions = new Captions(LEAST_MS);
  let now = 0;
  const begin = (
    kind: DrawnMove,
    { endpointId = KITCHEN, latencyMs }: Partial<CapsuleLeg> = {},
  ) =>
    captions.begin('a capsule', {
      kind,
      endpointId,
      latencyMs,
      startMs: 0,
      durationMs: 0,
      look: { status: 'capsule', failures: 0 },
      tube: 'a tube',
      from: 0,
      to: 1,
    });
  const shown = () => {
    const { kind, endpointId } = captions.read(now);
    return endpointId === undefined ? kind : `${kind} ${endpointId}`;
  };
  shown();
  return {
    captions,
    shown,
    refuse: (endpointId = KITCHEN) =>
      begin('bounce', { endpointId, latencyMs: 5 }),
    drop: () => begin('drop'),
    wait: (ms: number) => {
      now += ms;
    },
    /** What is shown once there was time to read the last one. */
    next: () => {
      now += LEAST_MS;
      return shown();
    },
  };
}

describe('Captions', () => {
  it('starts with what a capsule is', () => {
    expect(tell().shown()).toBe('start');
  });

  it('tells an outage from the first refusal until the endpoint is back', () => {
    const { captions, refuse, drop, next } = tell();
    captions.behave(KITCHEN, 'down');
    expect(next()).toBe('start');

    refuse();
    expect(next()).toBe('refused kitchen');
    captions.circuit(KITCHEN, 'open');
    expect(next()).toBe('opened kitchen');
    // The test itself is over too soon to read about it.
    captions.circuit(KITCHEN, 'half_open');
    expect(next()).toBe('opened kitchen');
    captions.circuit(KITCHEN, 'open');
    expect(next()).toBe('stillDown kitchen');
    drop();
    expect(next()).toBe('dead');
    captions.behave(KITCHEN, 'healthy');
    expect(next()).toBe('repaired');
    captions.circuit(KITCHEN, 'half_open');
    captions.circuit(KITCHEN, 'closed');
    expect(next()).toBe('back kitchen');
  });

  it('leaves each one long enough to read, and then shows only the newest', () => {
    const { captions, refuse, shown, wait } = tell();
    wait(LEAST_MS);
    refuse();
    expect(shown()).toBe('refused kitchen');

    wait(LEAST_MS - 1);
    captions.circuit(KITCHEN, 'open');
    captions.circuit('accounts', 'open');
    expect(shown()).toBe('refused kitchen');

    wait(1);
    expect(shown()).toBe('opened accounts');
    wait(LEAST_MS);
    expect(shown()).toBe('opened accounts');
  });

  it('tells of a refusal and of a dead letter once in an outage', () => {
    const { captions, refuse, drop, next } = tell();
    captions.behave(KITCHEN, 'down');
    refuse();
    drop();
    expect(next()).toBe('dead');

    captions.circuit(KITCHEN, 'open');
    refuse();
    drop();
    expect(next()).toBe('opened kitchen');

    captions.behave(KITCHEN, 'healthy');
    captions.circuit(KITCHEN, 'closed');
    captions.behave(KITCHEN, 'down');
    refuse();
    expect(next()).toBe('refused kitchen');
  });

  it('does not call an endpoint down that was just repaired', () => {
    const { captions, next } = tell();
    captions.behave(KITCHEN, 'down');
    captions.circuit(KITCHEN, 'open');
    captions.circuit(KITCHEN, 'half_open');
    captions.behave(KITCHEN, 'healthy');

    // The test had failed before the repair, but its capsule lands only now.
    captions.circuit(KITCHEN, 'open');

    expect(next()).toBe('repaired');
  });

  it('says nothing about a circuit when a repair finds it closed', () => {
    const { captions, next } = tell();
    captions.behave(KITCHEN, 'down');
    captions.behave(KITCHEN, 'healthy');

    expect(next()).toBe('start');
  });

  it('does not call it a refusal when a slow endpoint takes too long', () => {
    const { captions, refuse, next } = tell();
    captions.behave(KITCHEN, 'slow');
    refuse();

    expect(next()).toBe('start');
  });

  it('starts over with another story, in which the same is still broken', () => {
    const { captions, refuse, shown, next } = tell();
    captions.behave(KITCHEN, 'down');
    refuse();
    expect(next()).toBe('refused kitchen');
    captions.circuit(KITCHEN, 'open');

    captions.reset();

    expect(shown()).toBe('start');
    expect(next()).toBe('start');
    refuse();
    expect(next()).toBe('refused kitchen');
  });
});
