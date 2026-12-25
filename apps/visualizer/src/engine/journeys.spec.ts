import { describe, expect, it } from 'vitest';
import { capsuleKey, type VizEvent } from '../contract/viz-event.js';
import { Simulator } from '../simulator/simulator.js';
import {
  type CapsuleLeg,
  type DrawnMove,
  Journeys,
  type Routes,
} from './journeys.js';

const TRIPS: Record<DrawnMove, { tube: string; durationMs: number }> = {
  inbound: { tube: 'station>sorter', durationMs: 1_000 },
  deliver: { tube: 'sorter>hatch', durationMs: 800 },
  moveUp: { tube: 'sorter>hatch', durationMs: 100 },
  accept: { tube: 'sorter>hatch', durationMs: 200 },
  bounce: { tube: 'sorter>hatch', durationMs: 400 },
  toLoop: { tube: 'sorter>loop', durationMs: 500 },
  fromLoop: { tube: 'loop>sorter', durationMs: 500 },
  drop: { tube: 'sorter>bin', durationMs: 600 },
};

/** With the places in the line as they are, instead of shares of a tube. */
const ROUTES: Routes = (move, { tenantId }, places) =>
  tenantId === 'nobody' ? undefined : { ...TRIPS[move], ...places };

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
      '100 inbound station>sorter',
      '1100 deliver sorter>hatch',
      '1900 accept sorter>hatch',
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

    expect(said.at(-1)).toBe('4100 accept sorter>hatch');
  });

  it('waits in the sorter until the attempt starts', () => {
    const { hear, until, said } = tell();
    hear(created);
    hear({ ...started, at: 3_000 });

    until(10_000);

    expect(said.at(-1)).toBe('3000 deliver sorter>hatch');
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
      '1900 bounce sorter>hatch',
      '2300 toLoop sorter>loop',
      '3700 fromLoop loop>sorter',
      '4200 deliver sorter>hatch',
      '5000 accept sorter>hatch',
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

    expect(said).toEqual(['100 inbound station>sorter']);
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
    expect(said).toEqual(['100 inbound station>sorter']);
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
      const kinds = journey.map(({ kind }) => kind);
      expect(kinds.filter((kind) => kind !== 'moveUp')).toEqual([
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

/** Deliveries to one building, and what each capsule does at its hatch. */
function line() {
  const { journeys, until, legs } = tell();
  let seq = 0;
  const hear = (id: string, event: object) =>
    journeys.add([
      { v: 1, seq: seq++, ...REF, deliveryId: id, ...event },
    ] as never);
  return {
    until,
    /** At the hatch, or in its place in the line, 1,800 ms later. */
    send: (id: string, at: number, endpointId = 'kitchen') => {
      hear(id, { type: 'delivery.created', at, endpointId });
      hear(id, { type: 'attempt.started', at, attempt: 1, endpointId });
    },
    accept: (id: string, at: number) =>
      hear(id, { ...succeeded, deliveryId: id, at }),
    refuse: (id: string, at: number) =>
      hear(id, { ...failed, deliveryId: id, at }),
    /** Each move at the hatch: when, what, and from which place to which. */
    movesOf: (id: string) =>
      legs
        .filter(({ key }) => key === capsuleKey({ deliveryId: id }))
        .filter(({ tube }) => tube === 'sorter>hatch')
        .map(
          ({ startMs, kind, from, to }) => `${startMs} ${kind} ${from}>${to}`,
        ),
  };
}

describe('Journeys, where several wait at one hatch', () => {
  it('lines them up, each a place further back', () => {
    const { send, until, movesOf } = line();
    ['a', 'b', 'c'].forEach((id, i) => send(id, i * 100));
    until(5_000);

    expect(movesOf('a')).toEqual(['1000 deliver 0>0']);
    expect(movesOf('b')).toEqual(['1100 deliver 0>1']);
    expect(movesOf('c')).toEqual(['1200 deliver 0>2']);
  });

  it('moves the others up when the first goes in', () => {
    const { send, accept, until, movesOf } = line();
    ['a', 'b', 'c'].forEach((id, i) => send(id, i * 100));
    until(5_000);
    accept('a', 5_100);
    until(6_000);

    expect(movesOf('a').at(-1)).toBe('5100 accept 0>0');
    expect(movesOf('b').at(-1)).toBe('5100 moveUp 1>0');
    expect(movesOf('c').at(-1)).toBe('5100 moveUp 2>1');
  });

  it('lets one out of the middle, and only those behind it move up', () => {
    const { send, refuse, until, movesOf } = line();
    ['a', 'b', 'c'].forEach((id, i) => send(id, i * 100));
    until(5_000);
    refuse('b', 5_100);
    until(6_000);

    expect(movesOf('a')).toHaveLength(1);
    expect(movesOf('b').at(-1)).toBe('5100 bounce 1>0');
    expect(movesOf('c').at(-1)).toBe('5100 moveUp 2>1');
  });

  it('moves up only after it has arrived, then over all the free places', () => {
    const { send, accept, until, movesOf } = line();
    ['a', 'b', 'c'].forEach((id, i) => send(id, i * 100));
    until(1_850);
    accept('a', 1_860);
    accept('b', 1_950);
    until(5_000);

    // It was on its way to the third place until 2000.
    expect(movesOf('c')).toEqual(['1200 deliver 0>2', '2000 moveUp 2>0']);
  });

  it('does not stop short for one that will be gone by then', () => {
    const { send, accept, until, movesOf } = line();
    send('a', 0);
    accept('a', 50);
    send('b', 100);
    until(5_000);

    expect(movesOf('b')).toEqual(['1100 deliver 0>0']);
  });

  it('finishes moving up before it goes in', () => {
    const { send, accept, until, movesOf } = line();
    send('a', 0);
    send('b', 100);
    until(5_000);
    accept('a', 5_000);
    until(5_010);
    accept('b', 5_050);
    until(6_000);

    expect(movesOf('b').slice(1)).toEqual([
      '5000 moveUp 1>0',
      '5100 accept 0>0',
    ]);
  });

  it('has a line of its own for each building', () => {
    const { send, until, movesOf } = line();
    send('a', 0);
    send('b', 100, 'accounts');
    until(5_000);

    expect(movesOf('b')).toEqual(['1100 deliver 0>0']);
  });

  it('starts with no one in line in another story', () => {
    const { journeys, hear, until, legs } = tell();
    hear(created);
    hear(started);
    until(5_000);
    journeys.reset();
    journeys.add([
      { v: 1, seq: 0, ...created },
      { v: 1, seq: 1, ...started },
    ]);
    until(10_000);

    expect(legs.at(-1)).toMatchObject({ kind: 'deliver', to: 0 });
  });

  it('never has two at rest in one place, nor a gap for long', () => {
    const simulator = new Simulator({ seed: 2 });
    for (const id of ['bakery-accounts', 'bookshop-newsletter']) {
      simulator.setEndpointBehaviour(id, 'slow');
    }
    const journeys = new Journeys(ROUTES);
    const endpoints = new Map<string, string>();
    const waiting = new Map<string, CapsuleLeg>();
    let longest = 0;

    for (let now = 0; now <= 180_000; now += 20) {
      const events = simulator.advance(now);
      for (const event of events) {
        if (event.type !== 'delivery.created') continue;
        endpoints.set(capsuleKey(event), event.endpointId);
      }
      journeys.add(events);
      journeys.advance(now, {
        begin: (key, leg) => {
          if (leg.kind === 'deliver' || leg.kind === 'moveUp') {
            waiting.set(key, leg);
          } else waiting.delete(key);
        },
        end: (key) => waiting.delete(key),
      });

      const lines = new Map<string, CapsuleLeg[]>();
      for (const [key, leg] of waiting) {
        const id = endpoints.get(key)!;
        lines.set(id, [...(lines.get(id) ?? []), leg]);
      }
      for (const legs of lines.values()) {
        const resting = legs.filter((l) => l.startMs + l.durationMs < now);
        const places = resting.map(({ to }) => to).sort((a, b) => a - b);
        expect(new Set(places).size).toBe(places.length);
        // Nobody moves, so everybody is as far forward as can be.
        if (resting.length === legs.length) {
          expect(places).toEqual(places.map((_, i) => i));
          longest = Math.max(longest, places.length);
        }
      }
    }

    // Otherwise there was no line to look at.
    expect(longest).toBeGreaterThan(3);
  });
});
