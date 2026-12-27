import { describe, expect, it } from 'vitest';
import {
  capsuleKey,
  type CircuitState,
  type VizEvent,
} from '../contract/viz-event.js';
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
  // They take no time here, which keeps the sums of the other tests simple.
  toBarrier: { tube: 'sorter>hatch', durationMs: 0 },
  turnBack: { tube: 'sorter>hatch', durationMs: 0 },
  toLoop: { tube: 'sorter>loop', durationMs: 500 },
  circle: { tube: 'loop', durationMs: 1_000 },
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
  /** What the lamps show, and when they were asked. */
  const circuits: string[] = [];
  const legs: (CapsuleLeg & { key: string })[] = [];
  /** The events that the capsules have come to. */
  const news: string[] = [];
  type Told = VizEvent extends infer E
    ? E extends VizEvent
      ? Omit<E, 'v' | 'seq'>
      : never
    : never;
  return {
    journeys,
    said,
    legs,
    circuits,
    news,
    hear: (event: Told) =>
      journeys.add([{ v: 1, seq: seq++, ...event } as VizEvent]),
    until: (now: number) =>
      journeys.advance(now, {
        begin: (key, leg) => {
          legs.push({ key, ...leg });
          said.push(`${leg.startMs} ${leg.kind} ${leg.tube}`);
        },
        end: () => said.push('end'),
        reached: (_, event) => news.push(event.type),
        circuit: (endpointId, state) =>
          circuits.push(`${now} ${endpointId} ${state}`),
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
      '2800 circle loop',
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

  it('turns back at the barrier when nothing was sent', () => {
    const { hear, until, said } = tell();
    hear(created);
    hear({
      type: 'delivery.parked',
      at: 110,
      ...REF,
      reason: 'circuit_open',
      delayMs: 3_500,
    });

    until(3_000);

    expect(said.slice(1)).toEqual([
      '1100 toBarrier sorter>hatch',
      '1100 turnBack sorter>hatch',
      '1100 toLoop sorter>loop',
      '1600 circle loop',
    ]);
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
        circuit: () => {},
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
    const problems: string[] = [];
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
        circuit: () => {},
      });

      const lines = new Map<string, CapsuleLeg[]>();
      for (const [key, leg] of waiting) {
        const id = endpoints.get(key)!;
        lines.set(id, [...(lines.get(id) ?? []), leg]);
      }
      for (const legs of lines.values()) {
        const resting = legs.filter((l) => l.startMs + l.durationMs < now);
        const places = resting.map(({ to }) => to).sort((a, b) => a - b);
        if (new Set(places).size !== places.length) {
          problems.push(`${now}: two in one place of ${places.join()}`);
        }
        // Nobody moves, so everybody is as far forward as can be.
        if (resting.length === legs.length) {
          if (places.some((place, i) => place !== i)) {
            problems.push(`${now}: a gap in ${places.join()}`);
          }
          longest = Math.max(longest, places.length);
        }
      }
    }

    expect(problems).toEqual([]);
    // Otherwise there was no line to look at.
    expect(longest).toBeGreaterThan(3);
  });
});

describe('Journeys, in the loop', () => {
  const parked = (at: number, delayMs: number) =>
    ({
      type: 'delivery.parked',
      at,
      ...REF,
      reason: 'circuit_open',
      delayMs,
    }) as const;
  /** Each round: when it begins and ends, and from which lap to which. */
  const roundsOf = (legs: readonly CapsuleLeg[]) =>
    legs
      .filter(({ kind }) => kind === 'circle')
      .map(
        ({ startMs, durationMs, from, to }) =>
          `${startMs}-${Math.round(startMs + durationMs)} ${from}>${to}`,
      );

  it('circles so that it is at the way out just when its wait is over', () => {
    const { hear, until, legs } = tell();
    hear(created);
    // In the loop from 1600 on, so 2.4 laps are left. It can do 2.5.
    hear(parked(100, 3_900));
    until(3_999);

    expect(roundsOf(legs)).toEqual(['1600-4000 0>2.5']);
  });

  it('goes on from the way out when it has to wait again', () => {
    const { hear, until, legs } = tell();
    hear(created);
    hear(parked(100, 3_900));
    hear(parked(4_000, 3_300));
    hear({ ...started, at: 7_300 });
    until(9_000);

    expect(roundsOf(legs)).toEqual(['1600-4000 0>2.5', '4000-7300 0.5>3.5']);
    expect(legs.find(({ kind }) => kind === 'fromLoop')?.startMs).toBe(7_300);
  });

  it('hurries to the way out when it is late, but not without limit', () => {
    const { hear, until, legs } = tell();
    hear(created);
    hear(parked(100, 1_600));
    hear({ ...started, at: 1_700 });
    until(9_000);

    // Half a lap at one and a half times the speed.
    expect(roundsOf(legs)).toEqual(['1600-1933 0>0.5']);
  });

  it('leaves at once when it is at the way out and late', () => {
    const { hear, until, legs } = tell();
    hear(created);
    hear(parked(100, 1_600));
    hear(parked(1_700, 100));
    hear({ ...started, at: 1_800 });
    until(9_000);

    expect(roundsOf(legs)).toHaveLength(1);
    const leaves = legs.find(({ kind }) => kind === 'fromLoop')?.startMs;
    expect(leaves).toBeCloseTo(1_933, 0);
  });

  it('goes half way round before it leaves, also if it never had to wait', () => {
    const { hear, until, legs } = tell();
    hear(created);
    hear({ ...failed, at: 110, attempt: 8, reason: 'circuit_open' });
    hear({ type: 'delivery.dead_lettered', at: 110, ...REF, attempts: 8 });
    until(9_000);

    expect(legs.map(({ kind }) => kind)).toEqual([
      'inbound',
      'toBarrier',
      'turnBack',
      'toLoop',
      'circle',
      'fromLoop',
      'drop',
    ]);
  });

  it('keeps going round when no news comes', () => {
    const { hear, until, legs } = tell();
    hear(created);
    hear(parked(100, 3_900));
    until(5_500);
    hear({ ...started, at: 5_600 });
    until(9_000);

    expect(roundsOf(legs)).toEqual([
      '1600-4000 0>2.5',
      '4000-5000 0.5>1.5',
      '5000-6000 0.5>1.5',
    ]);
    expect(legs.find(({ kind }) => kind === 'fromLoop')?.startMs).toBe(6_000);
  });

  it('is not held up by a wait that is told twice', () => {
    const { hear, until, legs } = tell();
    hear(created);
    hear(parked(100, 3_900));
    hear(parked(100, 3_900));
    hear({ ...started, at: 4_000 });
    until(9_000);

    expect(legs.find(({ kind }) => kind === 'fromLoop')?.startMs).toBe(4_000);
  });

  it('never jumps in the loop, and never races, all through an outage', () => {
    const simulator = new Simulator({ seed: 4 });
    simulator.setEndpointBehaviour('bakery-accounts', 'down');
    simulator.setEndpointBehaviour('clinic-calendar', 'flaky');
    const journeys = new Journeys(ROUTES);
    const legs = new Map<string, CapsuleLeg[]>();
    for (let now = 0; now <= 120_000; now += 100) {
      journeys.add(simulator.advance(now));
      journeys.advance(now, {
        begin: (key, leg) => legs.set(key, [...(legs.get(key) ?? []), leg]),
        end: () => {},
        circuit: () => {},
      });
    }

    let rounds = 0;
    for (const journey of legs.values()) {
      journey.forEach((leg, i) => {
        const before = journey[i - 1];
        if (leg.kind === 'fromLoop') {
          expect(before?.kind).toBe('circle');
          expect((before?.to ?? 0) % 1).toBe(0.5);
        }
        if (leg.kind !== 'circle') return;
        rounds++;
        expect(leg.from).toBe(before?.kind === 'circle' ? 0.5 : 0);
        expect(leg.startMs).toBeGreaterThanOrEqual(
          before!.startMs + before!.durationMs - 1e-6,
        );
        const speed = ((leg.to - leg.from) * 1_000) / leg.durationMs;
        expect(speed).toBeLessThanOrEqual(1.5 + 1e-9);
        // The slowest is half a lap in the time of almost a whole one.
        expect(speed).toBeGreaterThan(0.49);
      });
    }
    expect(rounds).toBeGreaterThan(500);
  });
});

describe('Journeys, and how a capsule looks', () => {
  /** Each leg, with the state and the failures that its capsule shows. */
  const looksOf = (legs: readonly CapsuleLeg[]) =>
    legs.map(({ kind, look }) => `${kind} ${look.status} ${look.failures}`);

  it('shows each leg what the event behind it means', () => {
    const { hear, until, legs } = tell();
    hear(created);
    hear(started);
    hear(failed);
    hear(retry);
    hear({ ...started, at: 3_700, attempt: 2 });
    hear({ ...succeeded, at: 3_800, attempt: 2 });
    until(20_000);

    expect(looksOf(legs)).toEqual([
      'inbound capsule 0',
      'deliver capsule 0',
      'bounce capsuleRefused 1',
      'toLoop capsuleWaiting 1',
      'circle capsuleWaiting 1',
      'fromLoop capsuleWaiting 1',
      'deliver capsuleWaiting 1',
      'accept capsuleAccepted 1',
    ]);
  });

  it('tells a wait for the circuit from a wait for a retry', () => {
    const { hear, until, legs } = tell();
    hear(created);
    hear({
      type: 'delivery.parked',
      at: 110,
      ...REF,
      reason: 'circuit_open',
      delayMs: 3_500,
    });
    hear({ ...failed, at: 3_610, reason: 'circuit_open' });
    hear({ ...retry, at: 3_610 });
    until(4_000);

    expect(looksOf(legs).slice(1)).toEqual([
      'toBarrier capsuleParked 0',
      'turnBack capsuleParked 0',
      'toLoop capsuleParked 0',
      'circle capsuleParked 0',
      'circle capsuleWaiting 1',
    ]);
  });

  it('is dead on its way to the bin, not before', () => {
    const { hear, until, legs } = tell();
    hear(created);
    hear({ ...started, attempt: 8 });
    hear({ ...failed, attempt: 8 });
    hear({ type: 'delivery.dead_lettered', at: 200, ...REF, attempts: 8 });
    until(9_000);

    expect(looksOf(legs).slice(2)).toEqual([
      'bounce capsuleRefused 8',
      'drop capsuleDead 8',
    ]);
  });

  it('keeps its look while it moves up in a line', () => {
    const { hear, until, legs, journeys } = tell();
    hear(created);
    hear(started);
    const other = { ...REF, deliveryId: 'dlv-2' };
    journeys.add([
      { v: 1, seq: 10, ...created, ...other, at: 150 },
      { v: 1, seq: 11, ...started, ...other, at: 160, attempt: 3 },
    ]);
    until(3_000);
    journeys.add([{ v: 1, seq: 12, ...succeeded, at: 3_100 }]);
    until(3_200);

    expect(legs.at(-1)).toMatchObject({
      kind: 'moveUp',
      look: { status: 'capsuleWaiting' },
    });
  });
});

describe('Journeys, with attempts that are not shown', () => {
  it('keeps the capsule in the loop, and counts them on it', () => {
    const { journeys, hear, until, legs } = tell();
    journeys.isHidden = (event) =>
      'attempt' in event && event.attempt > 1 && event.attempt < 4;
    hear(created);
    hear(started);
    hear(failed);
    hear(retry);
    for (const attempt of [2, 3]) {
      const at = 200 + (attempt - 1) * 3_500;
      hear({ ...started, at, attempt });
      hear({ ...failed, at: at + 5, attempt });
      hear({ ...retry, at: at + 5, nextAttempt: attempt + 1 });
    }
    hear({ ...started, at: 10_710, attempt: 4 });

    until(30_000);

    // Only the first attempt and the fourth go to the building.
    const told = legs.map(({ kind, look }) => `${kind} ${look.failures}`);
    expect(told).toEqual([
      'inbound 0',
      'deliver 0',
      'bounce 1',
      'toLoop 1',
      'circle 1',
      'circle 2',
      'circle 3',
      'fromLoop 3',
      'deliver 3',
    ]);
  });
});

describe('Journeys, and how long a call took', () => {
  const latencies = (legs: CapsuleLeg[]) =>
    legs.map(({ kind, latencyMs }) => [kind, latencyMs]);

  it('tells it with the leg that shows the answer, and with no other', () => {
    const { hear, until, legs } = tell();
    hear(created);
    hear(started);
    hear({ ...failed, latencyMs: 90 });
    hear(retry);
    hear({ ...started, at: 3_700, attempt: 2 });
    hear({ ...succeeded, at: 3_760, attempt: 2, latencyMs: 60 });

    until(30_000);

    expect(latencies(legs)).toEqual([
      ['inbound', undefined],
      ['deliver', undefined],
      ['bounce', 90],
      ['toLoop', undefined],
      ['circle', undefined],
      ['fromLoop', undefined],
      ['deliver', undefined],
      ['accept', 60],
    ]);
  });

  it('has none for an attempt that made no call', () => {
    const { hear, until, legs } = tell();
    hear(created);
    hear({ ...failed, reason: 'circuit_open', latencyMs: 0 });

    until(1_500);

    expect(legs.map(({ kind }) => kind)).toContain('turnBack');
    expect(legs.every(({ latencyMs }) => latencyMs === undefined)).toBe(true);
  });
});

describe('Journeys, and who is on the way to a barrier', () => {
  const at = (journeys: Journeys, now: number, id = 'kitchen') => {
    const { calling, stopping } = journeys.traffic(id, now);
    return `${calling ? 'calling' : ''}${stopping ? 'stopping' : ''}`;
  };

  it('knows of a call from when it is told until the capsule has passed', () => {
    const { journeys, hear, until } = tell();
    hear(created);
    expect(at(journeys, 100)).toBe('');
    hear(started);
    // All over for the delivery, but its capsule has not even left.
    hear(succeeded);
    until(900);
    expect(at(journeys, 900)).toBe('calling');
    expect(at(journeys, 900, 'accounts')).toBe('');

    // It takes 800 ms to the hatch, and the barrier is on the way.
    until(1_200);
    expect(at(journeys, 1_200)).toBe('calling');
    until(1_890);
    expect(at(journeys, 1_890)).toBe('');
  });

  it('knows of one that will be stopped until it has turned back', () => {
    const { journeys, hear, until } = tell();
    hear(created);
    hear({
      type: 'delivery.parked',
      at: 110,
      ...REF,
      reason: 'circuit_open',
      delayMs: 3_500,
    });
    until(900);
    expect(at(journeys, 900)).toBe('stopping');
    until(1_200);
    expect(at(journeys, 1_200)).toBe('');
  });

  it('counts every one of several, and none in another story', () => {
    const { journeys, until } = tell();
    const both = ['a', 'b'].flatMap((deliveryId, i) => [
      { v: 1, seq: 2 * i, ...created, deliveryId, at: i * 500 },
      { v: 1, seq: 2 * i + 1, ...started, deliveryId, at: i * 500 },
    ]) as VizEvent[];
    journeys.add(both);
    // The first has passed, and the second leaves the sorter only at 1500.
    until(1_499);
    expect(at(journeys, 1_499)).toBe('calling');

    journeys.reset();
    expect(at(journeys, 0)).toBe('');
  });
});

describe('Journeys, and when a circuit changes on screen', () => {
  const change = (at: number, state: CircuitState) =>
    ({ type: 'circuit.changed', at, endpointId: 'kitchen', state }) as const;
  /** Asks every 10 ms, so a change is seen at most that late. */
  const watch = (
    { until }: Pick<ReturnType<typeof tell>, 'until'>,
    from: number,
    to: number,
  ) => {
    for (let now = from; now <= to; now += 10) until(now);
  };

  it('opens when the capsule that tripped it is refused, not before', () => {
    const story = tell();
    story.hear(created);
    story.hear(started);
    story.hear(failed);
    story.hear(change(failed.at, 'open'));
    watch(story, 0, 3_000);

    expect(story.said).toContain('1900 bounce sorter>hatch');
    expect(story.circuits).toEqual(['1900 kitchen open']);
  });

  it.each([
    ['closed', succeeded],
    ['open', failed],
  ] as const)(
    'tests with one capsule until it is %s again',
    (after, answer) => {
      const story = tell();
      story.hear(created);
      story.hear({ ...failed, at: 110, reason: 'circuit_open' });
      story.hear({ ...retry, at: 110 });
      story.hear(change(3_610, 'half_open'));
      story.hear({ ...started, at: 3_610, attempt: 2 });
      story.hear({ ...answer, at: 3_620, attempt: 2 });
      story.hear(change(3_620, after));
      watch(story, 0, 6_000);

      // From the loop it takes 500 ms to the sorter, and 800 ms to the hatch.
      expect(story.circuits).toEqual([
        '3610 kitchen half_open',
        `4910 kitchen ${after}`,
      ]);
      const test = story.legs.filter(({ startMs }) => startMs >= 3_610);
      expect(test.map(({ look }) => look.status).slice(0, 3)).toEqual([
        'capsuleTest',
        'capsuleTest',
        after === 'open' ? 'capsuleRefused' : 'capsuleAccepted',
      ]);
    },
  );

  it('marks only the first capsule after the cooldown as the test', () => {
    const story = tell();
    const other = { ...REF, deliveryId: 'dlv-2' };
    story.hear(created);
    story.hear({ ...created, ...other });
    story.hear(change(110, 'half_open'));
    story.hear(started);
    story.hear({ ...started, ...other, at: 120 });
    watch(story, 0, 3_000);

    const statuses = story.legs
      .filter(({ kind }) => kind === 'deliver')
      .map(({ look }) => look.status);
    expect(statuses).toEqual(['capsuleTest', 'capsule']);
  });

  it('changes at once when it knows of no capsule behind it', () => {
    const story = tell();
    story.hear(change(100, 'open'));
    watch(story, 0, 200);

    expect(story.circuits).toEqual(['0 kitchen open']);
  });

  it('does not go back to an older state when a capsule comes late', () => {
    const story = tell();
    story.hear(created);
    story.hear(started);
    story.hear(failed);
    story.hear(change(failed.at, 'open'));
    // No capsule is known for this one, so it shows before the bounce.
    story.hear(change(300, 'closed'));
    watch(story, 0, 3_000);

    expect(story.circuits).toEqual(['0 kitchen closed']);
  });

  it('shows every change of a long outage, in order, or a newer one', () => {
    const simulator = new Simulator({ seed: 6 });
    simulator.setEndpointBehaviour('bakery-accounts', 'error500');
    const journeys = new Journeys(ROUTES);
    const told: string[] = [];
    const shown: string[] = [];
    for (let now = 0; now <= 120_000; now += 50) {
      if (now === 60_000) {
        simulator.setEndpointBehaviour('bakery-accounts', 'healthy');
      }
      const events = simulator.advance(now);
      for (const event of events) {
        if (event.type === 'circuit.changed') told.push(event.state);
      }
      journeys.add(events);
      journeys.advance(now, {
        begin: () => {},
        end: () => {},
        circuit: (_, state) => shown.push(state),
      });
    }

    expect(told.length).toBeGreaterThan(6);
    expect(shown).toEqual(told);
    expect(shown.at(-1)).toBe('closed');
  });
});

describe('Journeys, and what a capsule has come to', () => {
  it('tells an event when it is to be seen, not when it happens', () => {
    const { hear, until, news } = tell();
    hear(created);
    hear(started);
    hear(failed);
    hear(retry);

    until(1_099);
    expect(news).toEqual(['delivery.created']);
    // It sets off for the hatch at 1.1 s, and is there at 1.9 s.
    until(1_899);
    expect(news.slice(1)).toEqual(['attempt.started']);
    until(1_900);
    expect(news.slice(2)).toEqual(['attempt.failed']);
    // Back at the sorter at 2.3 s, and in the loop at 2.8 s.
    until(2_799);
    expect(news.slice(3)).toEqual([]);
    until(2_800);
    expect(news.slice(3)).toEqual(['retry.scheduled']);
  });

  it('tells of an attempt that moves nothing, because no call was made', () => {
    const { hear, until, news } = tell();
    const stopped = { ...failed, reason: 'circuit_open' } as const;
    hear(created);
    hear(stopped);
    hear(retry);
    until(3_000);
    expect(news.slice(1)).toEqual(['attempt.failed', 'retry.scheduled']);

    // It is in the loop by now, and stays there.
    hear({ ...stopped, at: 3_700, attempt: 2 });
    hear({ ...retry, at: 3_700, nextAttempt: 3 });
    until(3_699);
    expect(news).toHaveLength(3);
    until(6_000);
    expect(news.slice(3)).toEqual(['attempt.failed', 'retry.scheduled']);
  });

  it('tells of the bin only when the capsule falls into it', () => {
    const { hear, until, news } = tell();
    hear(created);
    hear({ ...failed, reason: 'circuit_open' });
    hear({ type: 'delivery.dead_lettered', at: 200, ...REF, attempts: 1 });
    until(2_199);
    expect(news.at(-1)).toBe('attempt.failed');

    until(10_000);
    expect(news.at(-1)).toBe('delivery.dead_lettered');
    expect(news).toHaveLength(3);
  });

  it('says nothing twice', () => {
    const { hear, until, news } = tell();
    hear(created);
    hear(started);
    hear(started);
    hear(failed);
    hear(failed);
    hear(retry);
    hear(started);

    until(10_000);

    expect(news).toEqual([
      'delivery.created',
      'attempt.started',
      'attempt.failed',
      'retry.scheduled',
    ]);
  });
});
