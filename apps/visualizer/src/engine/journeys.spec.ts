import { describe, expect, it } from 'vitest';
import { capsuleKey, type VizEvent } from '../contract/viz-event.js';
import { Simulator } from '../simulator/simulator.js';
import { type CapsuleLeg, Journeys, type Routes } from './journeys.js';

const ROUTES: Routes = (move, { tenantId, endpointId }) => {
  switch (move) {
    case 'inbound':
      return tenantId === 'nobody'
        ? undefined
        : { tube: `${tenantId}>sorter`, durationMs: 1_000 };
    case 'deliver':
      return { tube: `sorter>${endpointId}`, durationMs: 800 };
    case 'accept':
      return { tube: `sorter>${endpointId}`, durationMs: 200 };
    case 'bounce':
      return { tube: `sorter>${endpointId}`, durationMs: 400 };
    case 'toLoop':
      return { tube: 'sorter>loop', durationMs: 500 };
    case 'fromLoop':
      return { tube: 'loop>sorter', durationMs: 500 };
    case 'drop':
      return { tube: 'sorter>bin', durationMs: 600 };
  }
};

const REF = {
  deliveryId: 'dlv-1',
  eventId: 'evt-1',
  tenantId: 'bakery',
  endpointId: 'kitchen',
};
const KEY = capsuleKey(REF);

/** A story told by hand: the events, and what the capsules do about them. */
function tell() {
  const journeys = new Journeys(ROUTES);
  let seq = 0;
  const said: string[] = [];
  const legs: (CapsuleLeg & { key: string })[] = [];
  type Told = VizEvent extends infer E
    ? E extends VizEvent
      ? Omit<E, 'v' | 'seq'>
      : never
    : never;
  return {
    journeys,
    said,
    legs,
    hear: (event: Told) =>
      journeys.add([{ v: 1, seq: seq++, ...event } as VizEvent]),
    until: (now: number) =>
      journeys.advance(now, {
        begin: (key, leg) => {
          legs.push({ key, ...leg });
          said.push(`${leg.startMs} ${leg.kind} ${leg.tube}`);
        },
        end: () => said.push('end'),
      }),
  };
}

const created = { type: 'delivery.created', at: 100, ...REF } as const;
const started = {
  type: 'attempt.started',
  at: 110,
  ...REF,
  attempt: 1,
} as const;
const succeeded = {
  type: 'attempt.succeeded',
  at: 200,
  ...REF,
  attempt: 1,
  status: 200,
  latencyMs: 90,
} as const;
const failed = {
  type: 'attempt.failed',
  at: 200,
  ...REF,
  attempt: 1,
  reason: 'http_error',
  latencyMs: 90,
} as const;
const retry = {
  type: 'retry.scheduled',
  at: 200,
  ...REF,
  nextAttempt: 2,
  delayMs: 3_500,
  tier: 0,
} as const;

describe('Journeys', () => {
  it('flies the whole way, though the delivery is over before it has left', () => {
    const { hear, until, said } = tell();
    hear(created);
    hear(started);
    hear(succeeded);

    until(10_000);

    expect(said).toEqual([
      '100 inbound bakery>sorter',
      '1100 deliver sorter>kitchen',
      '1900 accept sorter>kitchen',
      'end',
    ]);
  });

  it('tells each leg when it begins, and not before', () => {
    const { hear, until, said } = tell();
    hear(created);
    hear(started);
    hear(succeeded);

    until(99);
    expect(said).toEqual([]);
    until(1_099);
    expect(said).toHaveLength(1);
    until(1_100);
    expect(said).toHaveLength(2);
    until(2_099);
    expect(said).toHaveLength(3);
    until(2_100);
    expect(said.at(-1)).toBe('end');
  });

  it('waits at the hatch for as long as the answer takes', () => {
    const { hear, until, said } = tell();
    hear(created);
    hear(started);
    until(4_000);
    expect(said).toHaveLength(2);

    hear({ ...succeeded, at: 4_100 });
    until(4_200);

    expect(said.at(-1)).toBe('4100 accept sorter>kitchen');
  });

  it('waits in the sorter until the attempt starts', () => {
    const { hear, until, said } = tell();
    hear(created);
    hear({ ...started, at: 3_000 });

    until(10_000);

    expect(said.at(-1)).toBe('3000 deliver sorter>kitchen');
  });

  it('bounces on arrival, though it was refused long before', () => {
    const { hear, until, said } = tell();
    hear(created);
    hear(started);
    hear(failed);
    hear(retry);
    hear({ ...started, at: 3_700, attempt: 2 });
    hear({ ...succeeded, at: 3_800, attempt: 2 });

    until(20_000);

    expect(said.slice(2)).toEqual([
      '1900 bounce sorter>kitchen',
      '2300 toLoop sorter>loop',
      '3700 fromLoop loop>sorter',
      '4200 deliver sorter>kitchen',
      '5000 accept sorter>kitchen',
      'end',
    ]);
  });

  it('ends in the bin, and not before it has landed there', () => {
    const { hear, until, said } = tell();
    hear(created);
    hear(started);
    hear({ ...failed, attempt: 1 });
    hear({ type: 'delivery.dead_lettered', at: 200, ...REF, attempts: 1 });

    until(2_899);
    expect(said.at(-1)).toBe('2300 drop sorter>bin');
    until(2_900);
    expect(said.at(-1)).toBe('end');
  });

  it('goes straight to the loop when nothing was sent', () => {
    // Until step 4.7 has a barrier to turn back at.
    const { hear, until, said } = tell();
    hear(created);
    hear({
      type: 'delivery.parked',
      at: 110,
      ...REF,
      reason: 'circuit_open',
      delayMs: 3_500,
    });

    until(10_000);

    expect(said.slice(1)).toEqual(['1100 toLoop sorter>loop']);
  });

  it('keeps a replay apart from its original', () => {
    const { hear, until, legs } = tell();
    hear(created);
    hear({ ...created, at: 500, replayId: 'rpl-1' });

    until(1_000);

    expect(legs.map(({ key }) => key)).toEqual([
      KEY,
      capsuleKey({ ...REF, replayId: 'rpl-1' }),
    ]);
  });

  it('ignores an event that it had before', () => {
    const { journeys, until, said } = tell();
    const event: VizEvent = { v: 1, seq: 7, ...created };
    journeys.add([event]);
    journeys.add([event]);

    until(10_000);

    expect(said).toEqual(['100 inbound bakery>sorter']);
  });

  it('leaves out what it has no way for, or missed the start of', () => {
    const { hear, until, said } = tell();
    hear({ ...created, tenantId: 'nobody' });
    hear(started);
    hear(succeeded);

    until(10_000);

    expect(said).toEqual([]);
  });

  it('forgets everything when another story starts', () => {
    const { journeys, hear, until, said } = tell();
    hear(created);
    hear(started);

    journeys.reset();
    until(10_000);
    expect(said).toEqual([]);

    // The next story counts from 0 again.
    journeys.add([{ v: 1, seq: 0, ...created }]);
    until(200);
    expect(said).toEqual(['100 inbound bakery>sorter']);
  });

  it('gives every delivery of a healthy story one unbroken journey', () => {
    const events = new Simulator({ seed: 1 }).advance(60_000);
    const journeys = new Journeys(ROUTES);
    journeys.add(events);
    const legs = new Map<string, CapsuleLeg[]>();
    const ended: string[] = [];

    for (let now = 0; now <= 70_000; now += 16) {
      journeys.advance(now, {
        begin: (key, leg) => {
          expect(leg.startMs).toBeLessThanOrEqual(now);
          expect(leg.startMs).toBeGreaterThan(now - 16);
          legs.set(key, [...(legs.get(key) ?? []), leg]);
        },
        end: (key) => ended.push(key),
      });
    }

    const made = events.flatMap((event) =>
      event.type === 'delivery.created' ? [capsuleKey(event)] : [],
    );
    expect(made.length).toBeGreaterThan(100);
    expect([...legs.keys()].sort()).toEqual([...made].sort());
    expect(new Set(ended).size).toBe(ended.length);
    for (const key of ended) {
      const journey = legs.get(key) ?? [];
      expect(journey.map(({ kind }) => kind)).toEqual([
        'inbound',
        'deliver',
        'accept',
      ]);
      journey.slice(1).forEach((leg, i) => {
        const before = journey[i]!;
        expect(leg.startMs).toBeGreaterThanOrEqual(
          before.startMs + before.durationMs,
        );
      });
    }
  });
});
