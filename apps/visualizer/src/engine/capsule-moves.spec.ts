import { describe, expect, it } from 'vitest';
import { capsuleKey, type VizEvent } from '../contract/viz-event.js';
import { ENDPOINT_BEHAVIOURS } from '../simulator/behaviour.js';
import { Simulator } from '../simulator/simulator.js';
import { WORLD } from '../simulator/world.js';
import {
  type CapsuleEvent,
  type CapsuleState,
  type Move,
  nextMoves,
} from './capsule-moves.js';

type Told = CapsuleEvent extends infer E
  ? E extends CapsuleEvent
    ? Omit<E, 'v' | 'seq' | 'at' | keyof typeof REF>
    : never
  : never;

const REF = {
  deliveryId: 'dlv-1',
  eventId: 'evt-1',
  tenantId: 'bakery',
  endpointId: 'kitchen',
};

const created: Told = { type: 'delivery.created' };
const started = (attempt: number): Told => ({
  type: 'attempt.started',
  attempt,
});
const succeeded = (attempt: number): Told => ({
  type: 'attempt.succeeded',
  attempt,
  status: 200,
  latencyMs: 90,
});
const refused = (attempt: number): Told => ({
  type: 'attempt.failed',
  attempt,
  reason: 'http_error',
  status: 500,
  latencyMs: 90,
});
/** Failed without a call: it waited too long for the circuit. */
const uncalled = (attempt: number): Told => ({
  type: 'attempt.failed',
  attempt,
  reason: 'circuit_open',
  latencyMs: 0,
});
const retry = (nextAttempt: number): Told => ({
  type: 'retry.scheduled',
  nextAttempt,
  delayMs: 3_500,
  tier: nextAttempt - 2,
});
const parked: Told = {
  type: 'delivery.parked',
  reason: 'circuit_open',
  delayMs: 3_500,
};
const dead = (attempts: number): Told => ({
  type: 'delivery.dead_lettered',
  attempts,
});

function follow(events: readonly CapsuleEvent[]) {
  let state: CapsuleState | undefined;
  /** What each event led to. */
  const steps = events.map((event) => {
    const next = nextMoves(state, event);
    state = next.state;
    return next.moves;
  });
  return { state, steps, moves: steps.flat() };
}

const tell = (...told: Told[]) =>
  follow(
    told.map(
      (event, seq) =>
        ({ v: 1, seq, at: seq, ...REF, ...event }) as CapsuleEvent,
    ),
  );

describe('nextMoves', () => {
  it('takes a delivery that is accepted in one go', () => {
    const { steps, state } = tell(created, started(1), succeeded(1));

    expect(steps).toEqual([['inbound'], ['deliver'], ['accept']]);
    expect(state).toMatchObject({ place: 'gone', failures: 0 });
  });

  it('bounces a refused one into the loop, and out again for its retry', () => {
    const { steps, state } = tell(
      created,
      started(1),
      refused(1),
      retry(2),
      started(2),
    );

    expect(steps.slice(2)).toEqual([
      ['bounce'],
      ['toLoop'],
      ['fromLoop', 'deliver'],
    ]);
    expect(state).toMatchObject({ place: 'hatch', failures: 1 });
  });

  it('drops one into the bin right after its last refusal', () => {
    const { steps, state } = tell(created, started(8), refused(8), dead(8));

    expect(steps.slice(2)).toEqual([['bounce'], ['drop']]);
    expect(state).toMatchObject({ place: 'gone', failures: 8 });
  });

  it.each([
    ['parked', parked],
    ['failed without a call', uncalled(1)],
  ])('turns a new one back at the barrier when it is %s', (_, stopped) => {
    const { steps, state } = tell(created, stopped);

    expect(steps[1]).toEqual(['toBarrier', 'turnBack', 'toLoop']);
    expect(state).toMatchObject({ place: 'loop' });
  });

  it('sends one from the loop to the barrier once, and then lets it wait', () => {
    const { steps, state } = tell(
      created,
      started(1),
      refused(1),
      retry(2),
      parked,
      parked,
      uncalled(2),
      retry(3),
      uncalled(3),
    );

    expect(steps.slice(4)).toEqual([
      ['fromLoop', 'toBarrier', 'turnBack', 'toLoop'],
      [],
      [],
      [],
      [],
    ]);
    expect(state).toMatchObject({ place: 'loop', failures: 3 });
  });

  it('does not count a park as a failure', () => {
    expect(tell(created, parked, parked).state?.failures).toBe(0);
  });

  it('takes one that never got through from the loop to the bin', () => {
    const { steps, state } = tell(created, uncalled(8), dead(8));

    expect(steps[2]).toEqual(['fromLoop', 'drop']);
    expect(state).toMatchObject({ place: 'gone', failures: 8 });
  });

  it('lets a success end it, also when the same attempt had failed', () => {
    // A worker that dies after logging a failure makes the call again.
    const { steps } = tell(
      created,
      started(1),
      refused(1),
      started(1),
      succeeded(1),
    );

    expect(steps.slice(3)).toEqual([[], ['deliver', 'accept']]);
  });

  it('ignores what comes late, about an attempt that is behind it', () => {
    const { steps, state } = tell(
      created,
      started(1),
      started(2),
      refused(1),
      retry(2),
    );

    expect(steps.slice(2)).toEqual([['bounce', 'deliver'], [], []]);
    expect(state).toMatchObject({ place: 'hatch' });
  });

  it('makes up for events that it missed', () => {
    expect(tell(created, succeeded(1)).steps[1]).toEqual(['deliver', 'accept']);
    expect(tell(created, refused(1)).steps[1]).toEqual(['deliver', 'bounce']);
    const missedRefusal = tell(created, started(1), retry(2));
    expect(missedRefusal.steps[2]).toEqual(['bounce', 'toLoop']);
    expect(missedRefusal.state).toMatchObject({ failures: 1 });
  });

  it('does nothing without a start, or after the end', () => {
    expect(tell(started(1), refused(1), parked, dead(8))).toMatchObject({
      moves: [],
      state: undefined,
    });
    expect(
      tell(created, succeeded(1), created, started(2), parked, dead(8)).moves,
    ).toEqual(['inbound', 'deliver', 'accept']);
  });

  it('leaves the start of a replay to the delivery that follows it', () => {
    const { steps } = tell(
      { type: 'delivery.replayed', replayId: 'rpl-1' },
      created,
    );

    expect(steps).toEqual([[], ['inbound']]);
  });

  it('does not change the state that it was given', () => {
    const before = Object.freeze(tell(created).state);
    nextMoves(before, {
      ...REF,
      ...parked,
      v: 1,
      seq: 1,
      at: 1,
    } as CapsuleEvent);

    expect(before).toEqual(tell(created).state);
  });
});

/** Where each move begins and ends. */
const ENDS: Record<Move, readonly [from: string, to: string]> = {
  inbound: ['station', 'sorter'],
  deliver: ['sorter', 'hatch'],
  accept: ['hatch', 'gone'],
  bounce: ['hatch', 'sorter'],
  toBarrier: ['sorter', 'barrier'],
  turnBack: ['barrier', 'sorter'],
  toLoop: ['sorter', 'loop'],
  fromLoop: ['loop', 'sorter'],
  drop: ['sorter', 'gone'],
};

/**
 * The first move that does not begin where the one before it ended. Found
 * without `expect`, which is slow when it is called for every single move.
 */
function breakIn(moves: readonly Move[]): string | undefined {
  let place = 'station';
  for (const move of moves) {
    const [from, to] = ENDS[move];
    if (from !== place) return `${move} from the ${place}`;
    place = to;
  }
  return undefined;
}

function expectUnbroken(moves: readonly Move[]): void {
  expect(breakIn(moves)).toBeUndefined();
}

/** The events of each capsule, from a story where every building has trouble. */
function troubledLives(): CapsuleEvent[][] {
  const simulator = new Simulator({ seed: 5 });
  const events: VizEvent[] = [];
  const endpoints = WORLD.tenants.flatMap((tenant) => tenant.endpoints);
  for (let minute = 0; minute < 6; minute++) {
    endpoints.forEach(({ id }, i) => {
      const nth = (minute + i) % ENDPOINT_BEHAVIOURS.length;
      simulator.setEndpointBehaviour(id, ENDPOINT_BEHAVIOURS[nth]!);
    });
    events.push(...simulator.advance((minute + 1) * 60_000));
  }
  const lives = new Map<string, CapsuleEvent[]>();
  for (const event of events) {
    if (!('deliveryId' in event)) continue;
    const key = capsuleKey(event);
    lives.set(key, [...(lives.get(key) ?? []), event]);
  }
  return [...lives.values()];
}

describe('nextMoves, over a long story with trouble everywhere', () => {
  const lives = troubledLives();
  const endOf = (life: readonly CapsuleEvent[]) => {
    const last = life.at(-1)?.type;
    if (last === 'attempt.succeeded') return 'accept';
    return last === 'delivery.dead_lettered' ? 'drop' : undefined;
  };

  it('has enough of everything to be worth the test', () => {
    const count = (move: Move) =>
      lives.filter((life) => follow(life).moves.includes(move)).length;

    expect(lives.length).toBeGreaterThan(1_000);
    for (const move of Object.keys(ENDS) as Move[]) {
      expect(count(move), move).toBeGreaterThan(20);
    }
  });

  it('gives every capsule one unbroken way, to where its events say', () => {
    for (const life of lives) {
      const { moves, state } = follow(life);
      expectUnbroken(moves);
      const end = endOf(life);
      if (end === undefined) expect(state?.place).not.toBe('gone');
      else expect(moves.at(-1)).toBe(end);
    }
  });

  it('moves nothing twice when every event comes twice', () => {
    for (const life of lives) {
      const twice = follow(life.flatMap((event) => [event, event]));
      expect(twice).toMatchObject({
        moves: follow(life).moves,
        state: follow(life).state,
      });
    }
  });

  it('gets to the same end when neighbouring events change places', () => {
    for (const life of lives) {
      // Pairs, from the first or the second on, so that all neighbours swap.
      for (const from of [0, 1]) {
        const mixed = [...life];
        for (let i = from; i + 1 < mixed.length; i += 2) {
          [mixed[i], mixed[i + 1]] = [mixed[i + 1]!, mixed[i]!];
        }
        const { moves } = follow(mixed);
        expectUnbroken(moves);
        const end = endOf(life);
        if (end !== undefined) expect(moves.at(-1)).toBe(end);
      }
    }
  });

  it('gets to the same end when any one event but the first is lost', () => {
    for (const life of lives) {
      const end = endOf(life);
      if (end === undefined) continue;
      const problems: string[] = [];
      for (let lost = 1; lost < life.length - 1; lost++) {
        const { moves } = follow(life.filter((_, i) => i !== lost));
        const broken = breakIn(moves);
        if (broken !== undefined) problems.push(`${lost} lost: ${broken}`);
        if (moves.at(-1) !== end) problems.push(`${lost} lost: no ${end}`);
      }
      expect(problems).toEqual([]);
    }
  });
});
