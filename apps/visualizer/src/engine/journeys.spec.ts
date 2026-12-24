import { describe, expect, it } from 'vitest';
import { capsuleKey, type VizEvent } from '../contract/viz-event.js';
import { Simulator } from '../simulator/simulator.js';
import { type CapsuleLeg, Journeys, type Routes } from './journeys.js';

const ROUTES: Routes = {
  toSorter: (tenantId) =>
    tenantId === 'nobody'
      ? undefined
      : { tube: `${tenantId}>sorter`, durationMs: 1_000 },
  toHatch: (endpointId) => ({ tube: `sorter>${endpointId}`, durationMs: 800 }),
  acceptMs: 200,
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

  it('takes a capsule away when its attempt fails, on arrival', () => {
    const { hear, until, said } = tell();
    hear(created);
    hear(started);
    hear(failed);
    // What follows is not drawn yet, and must not bring it back.
    hear({ ...started, at: 4_000, attempt: 2 });
    hear({ ...succeeded, at: 4_100, attempt: 2 });

    until(1_899);
    expect(said).toHaveLength(2);
    until(20_000);

    expect(said).toHaveLength(3);
    expect(said.at(-1)).toBe('end');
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
