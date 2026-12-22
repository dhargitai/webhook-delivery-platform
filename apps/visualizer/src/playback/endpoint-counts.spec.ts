import { describe, expect, it } from 'vitest';
import { capsuleKey, type VizEvent } from '../contract/viz-event.js';
import { Simulator } from '../simulator/simulator.js';
import { type Counts, EndpointCounts, NO_COUNTS } from './endpoint-counts.js';

type WithoutStamp<T> = T extends VizEvent ? Omit<T, 'v' | 'seq' | 'at'> : never;

const REF = {
  deliveryId: 'dlv-1',
  eventId: 'evt-1',
  tenantId: 'bakery',
  endpointId: 'kitchen',
};
const REPLAY = { ...REF, replayId: 'rpl-1' };

/** Counts for `kitchen` after each step in turn. */
function countsAfterEach(steps: WithoutStamp<VizEvent>[]): Counts[] {
  const counts = new EndpointCounts();
  return steps.map((step, index) => {
    counts.add([{ v: 1, seq: index + 1, at: index, ...step }]);
    return counts.snapshot()['kitchen'] ?? NO_COUNTS;
  });
}

const failed = (attempt: number) =>
  ({
    type: 'attempt.failed',
    ...REF,
    attempt,
    reason: 'timeout',
    latencyMs: 1,
  }) as const;
const retry = (nextAttempt: number) =>
  ({
    type: 'retry.scheduled',
    ...REF,
    nextAttempt,
    delayMs: 1,
    tier: nextAttempt - 2,
  }) as const;
const parked = {
  type: 'delivery.parked',
  ...REF,
  reason: 'circuit_open',
  delayMs: 1,
} as const;

describe('EndpointCounts', () => {
  it('counts a delivery as retrying from its first failure until it gets through', () => {
    const counts = countsAfterEach([
      { type: 'delivery.created', ...REF },
      { type: 'attempt.started', ...REF, attempt: 1 },
      failed(1),
      retry(2),
      { type: 'attempt.started', ...REF, attempt: 2 },
      {
        type: 'attempt.succeeded',
        ...REF,
        attempt: 2,
        status: 200,
        latencyMs: 1,
      },
    ]);

    const retrying = { ...NO_COUNTS, retrying: 1 };
    expect(counts.slice(0, 2)).toEqual([NO_COUNTS, NO_COUNTS]);
    expect(counts.slice(3)).toEqual([
      retrying,
      retrying,
      { ...NO_COUNTS, delivered: 1 },
    ]);
  });

  it('counts a parked delivery as parked only, until it is let through', () => {
    const counts = countsAfterEach([
      { type: 'delivery.created', ...REF },
      parked,
      { type: 'attempt.started', ...REF, attempt: 1 },
      retry(2),
      parked,
      { type: 'attempt.started', ...REF, attempt: 2 },
    ]);

    expect(counts.slice(1)).toEqual([
      { ...NO_COUNTS, parked: 1 },
      // On its first attempt again, so nothing has gone wrong yet.
      NO_COUNTS,
      { ...NO_COUNTS, retrying: 1 },
      { ...NO_COUNTS, parked: 1 },
      { ...NO_COUNTS, retrying: 1 },
    ]);
  });

  it('leaves the original in dead when its replay gets through', () => {
    const counts = countsAfterEach([
      { type: 'delivery.dead_lettered', ...REF, attempts: 8 },
      { type: 'delivery.replayed', ...REPLAY },
      { type: 'delivery.created', ...REPLAY },
      {
        type: 'attempt.succeeded',
        ...REPLAY,
        attempt: 1,
        status: 200,
        latencyMs: 1,
      },
    ]);

    expect(counts.at(-1)).toEqual({ ...NO_COUNTS, delivered: 1, dead: 1 });
  });

  it('counts an event that comes twice once', () => {
    const counts = new EndpointCounts();
    const event: VizEvent = {
      v: 1,
      seq: 5,
      at: 0,
      type: 'delivery.dead_lettered',
      ...REF,
      attempts: 8,
    };

    counts.add([event]);
    counts.add([event]);

    expect(counts.snapshot()['kitchen']?.dead).toBe(1);
  });

  it('agrees with a recount of a whole story, however it was cut into batches', () => {
    const sim = new Simulator({ seed: 1 });
    sim.setEndpointBehaviour('bakery-accounts', 'down');
    sim.setEndpointBehaviour('clinic-calendar', 'flaky');
    const counts = new EndpointCounts();
    const events: VizEvent[] = [];
    for (let now = 100; now <= 120_000; now += 100) {
      const batch = sim.advance(now);
      counts.add(batch);
      events.push(...batch);
    }

    const stories = new Map<
      string,
      Extract<VizEvent, { deliveryId: string }>[]
    >();
    for (const event of events) {
      if (!('deliveryId' in event)) continue;
      const key = capsuleKey(event);
      stories.set(key, [...(stories.get(key) ?? []), event]);
    }
    const expected: Record<string, Counts> = {};
    for (const story of stories.values()) {
      const last = story.at(-1);
      if (last === undefined) continue;
      const count = (expected[last.endpointId] ??= { ...NO_COUNTS });
      if (last.type === 'attempt.succeeded') count.delivered++;
      else if (last.type === 'delivery.dead_lettered') count.dead++;
      else if (last.type === 'delivery.parked') count.parked++;
      else if (story.some((e) => e.type === 'attempt.failed')) count.retrying++;
    }

    expect(expected['bakery-accounts']?.dead).toBeGreaterThan(5);
    expect(expected['bakery-accounts']?.retrying).toBeGreaterThan(5);
    expect(counts.snapshot()).toEqual(expected);
  });
});
