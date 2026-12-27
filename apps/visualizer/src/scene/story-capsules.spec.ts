import { describe, expect, it } from 'vitest';
import { capsuleKey, type VizEvent } from '../contract/viz-event.js';
import {
  SPAN_STRIDE,
  STATUSES,
  STYLE_STRIDE,
} from '../engine/capsule-source.js';
import { LEG_STRIDE, legCode } from '../engine/leg-shader.js';
import { Captions } from '../playback/captions.js';
import { StoryNumbers } from '../playback/story-numbers.js';
import { Simulator } from '../simulator/simulator.js';
import { CAPSULES } from '../tuning/capsules.js';
import { LAYOUT } from '../tuning/layout.js';
import { TUBES } from '../tuning/tubes.js';
import { curveRows } from './curve-rows.js';
import { StoryCapsules } from './story-capsules.js';
import { storyRoutes } from './story-routes.js';

const ROUTES = storyRoutes({
  handle: TUBES.handle,
  speed: CAPSULES.speed,
  pull: CAPSULES.suction,
  kick: CAPSULES.kick,
  lineGap: CAPSULES.lineGap,
});
const FIRST = { from: 0, to: 0 };
const KITCHEN = { tenantId: 'bakery', endpointId: 'bakery-kitchen' };
const ROWS = curveRows(LAYOUT, TUBES.handle).map(({ id }) => id);

/** One delivery to the kitchen, answered `latencyMs` after it started. */
function delivery(id: string, at: number, latencyMs = 50): VizEvent[] {
  const ref = {
    deliveryId: id,
    eventId: `evt-${id}`,
    tenantId: 'bakery',
    endpointId: 'bakery-kitchen',
  };
  const answer = { attempt: 1, status: 200, latencyMs };
  const told = [
    { type: 'delivery.created', at, ...ref },
    { type: 'attempt.started', at: at + 10, ...ref, attempt: 1 },
    { type: 'attempt.succeeded', at: at + 10 + latencyMs, ...ref, ...answer },
  ];
  return told.map((event) => ({ v: 1, seq: 0, ...event }) as VizEvent);
}

/** Numbered in the order they happen, as a source does. */
const inOrder = (events: VizEvent[]): VizEvent[] =>
  [...events]
    .sort((a, b) => a.at - b.at)
    .map((event, seq) => ({ ...event, seq }));

/** What the shader gets for the capsule in a slot. */
function legIn(capsules: StoryCapsules, slot: number) {
  const start = slot * LEG_STRIDE;
  const [startS, durationS, row, code] = capsules.legs.subarray(
    start,
    start + LEG_STRIDE,
  );
  const [from, to] = capsules.spans.subarray(
    slot * SPAN_STRIDE,
    slot * SPAN_STRIDE + SPAN_STRIDE,
  );
  return { startS, durationS, tube: ROWS[row ?? -1], code, from, to };
}

const IN = 'bakery:out>sorter:in:bakery';
const OUT = 'sorter:out:bakery-kitchen>bakery-kitchen:hatch';
const inS = (ROUTES('inbound', KITCHEN, FIRST)?.durationMs ?? 0) / 1_000;
const outS = (ROUTES('deliver', KITCHEN, FIRST)?.durationMs ?? 0) / 1_000;
/** A place in the list where nothing can be seen, whenever it is drawn. */
const EMPTY = legCode({ rest: 'vanish', lanes: 1 });

describe('StoryCapsules', () => {
  it('sends a delivery from its station to the hatch and in, in seconds', () => {
    const capsules = new StoryCapsules(10, ROUTES);
    capsules.add(inOrder(delivery('a', 1_000, 5_000)));

    expect(capsules.update(0.9)).toBe(false);
    expect(capsules.count).toBe(0);

    expect(capsules.update(1)).toBe(true);
    expect(capsules.count).toBe(1);
    expect(legIn(capsules, 0)).toMatchObject({ startS: 1, tube: IN });
    expect(legIn(capsules, 0).code).toBe(legCode({ rest: 'start', lanes: 1 }));

    capsules.update(1 + inS + 0.001);
    expect(legIn(capsules, 0).startS).toBeCloseTo(1 + inS, 3);
    expect(legIn(capsules, 0).tube).toBe(OUT);
    // It must not shrink there: the answer takes another few seconds.
    expect(legIn(capsules, 0).code).toBe(legCode({ rest: 'stop', lanes: 2 }));

    expect(capsules.update(1 + inS + outS + 0.5)).toBe(false);

    capsules.update(6.02);
    expect(legIn(capsules, 0).startS).toBeCloseTo(6.01, 3);
    expect(legIn(capsules, 0).code).toBe(legCode({ rest: 'vanish', lanes: 2 }));
  });

  it('kicks a refused one back through its tube, and on to the loop', () => {
    const capsules = new StoryCapsules(10, ROUTES);
    const [created, started] = delivery('a', 0);
    const ref = { ...KITCHEN, deliveryId: 'a', eventId: 'evt-a' };
    const refusedAt = 5_000;
    capsules.add(
      inOrder([
        created!,
        started!,
        {
          type: 'attempt.failed',
          at: refusedAt,
          ...ref,
          attempt: 1,
          reason: 'http_error',
          latencyMs: 4_990,
        } as VizEvent,
        {
          type: 'retry.scheduled',
          at: refusedAt,
          ...ref,
          nextAttempt: 2,
          delayMs: 3_500,
          tier: 0,
        } as VizEvent,
      ]),
    );

    capsules.update(5.01);
    expect(legIn(capsules, 0)).toMatchObject({
      startS: 5,
      tube: OUT,
      from: 1,
      to: 0,
    });
    expect(legIn(capsules, 0).code).toBe(legCode({ rest: 'kick', lanes: 2 }));

    capsules.update(6);
    expect(legIn(capsules, 0).tube).toBe('sorter:out:loop>loop:in');
    expect(legIn(capsules, 0).code).toBe(legCode({ rest: 'join', lanes: 1 }));

    capsules.update(8);
    expect(legIn(capsules, 0)).toMatchObject({ tube: 'loop', from: 0 });
    expect((legIn(capsules, 0).to ?? 0) % 1).toBe(0.5);
    expect(legIn(capsules, 0).code).toBe(legCode({ rest: 'round', lanes: 1 }));
    expect(capsules.live).toBe(1);
  });

  it('tells the shader how a capsule looks, and starts afresh for the next', () => {
    const capsules = new StoryCapsules(10, ROUTES);
    const [created, started, answered] = delivery('a', 0);
    const late = { ...started!, attempt: 3 } as VizEvent;
    const accepted = { ...answered!, attempt: 3 } as VizEvent;
    const styleOf = () => {
      const [status, , seed, failures] = capsules.styles;
      return { status: STATUSES[status ?? -1], seed, failures };
    };
    capsules.add(inOrder([created!, late, accepted, ...delivery('b', 9_000)]));

    capsules.update(0.5);
    const { seed } = styleOf();
    capsules.update(inS + 0.1);
    expect(styleOf()).toMatchObject({ status: 'capsuleWaiting' });
    capsules.update(8);
    capsules.update(9);
    // The place is the same, and so is what belongs to the place.
    expect(styleOf()).toEqual({ status: 'capsule', seed, failures: 0 });
  });

  it('tells the building what happens at its hatch, and to its circuit', () => {
    const hits: string[] = [];
    // One place, so that the second capsule cannot be drawn.
    const capsules = new StoryCapsules(1, ROUTES, {
      hatch: (id, hit, seconds) =>
        hits.push(`${id} ${hit} ${seconds.toFixed(2)}`),
      circuit: (id, state) => hits.push(`${id} is ${state}`),
      bin: (seconds) => hits.push(`bin ${seconds.toFixed(2)}`),
    });
    const [created, started] = delivery('b', 0);
    const refused = {
      ...started!,
      type: 'attempt.failed',
      at: 7_000,
      reason: 'timeout',
      latencyMs: 10,
    } as VizEvent;
    capsules.add(
      inOrder([
        ...delivery('a', 0, 5_000),
        created!,
        started!,
        refused,
        {
          v: 1,
          seq: 0,
          at: 7_000,
          type: 'circuit.changed',
          endpointId: 'bakery-kitchen',
          state: 'open',
        },
      ]),
    );
    capsules.update(9);

    expect(hits).toEqual([
      'bakery-kitchen gulp 5.01',
      'bakery-kitchen is open',
      'bakery-kitchen slam 7.00',
    ]);
  });

  it('tells the bin when a dead letter comes out of its tube', () => {
    const drops: number[] = [];
    const capsules = new StoryCapsules(1, ROUTES, {
      hatch: () => {},
      circuit: () => {},
      bin: (seconds) => drops.push(seconds),
    });
    const [created, started] = delivery('a', 0);
    const dead = {
      ...started!,
      type: 'delivery.dead_lettered',
      at: 3_000,
      attempts: 8,
    } as VizEvent;
    const refused = {
      ...started!,
      type: 'attempt.failed',
      at: 3_000,
      attempt: 8,
      reason: 'timeout',
      latencyMs: 10,
    } as VizEvent;
    capsules.add(inOrder([created!, started!, refused, dead]));
    capsules.update(9);

    const seconds = (move: 'bounce' | 'drop') =>
      (ROUTES(move, KITCHEN, FIRST)?.durationMs ?? 0) / 1_000;
    expect(drops).toHaveLength(1);
    expect(drops[0]).toBeCloseTo(3 + seconds('bounce') + seconds('drop'), 5);
  });

  it('counts every delivery, also the ones it has no place to draw', () => {
    const numbers = new StoryNumbers(30_000);
    const capsules = new StoryCapsules(1, ROUTES, undefined, numbers);
    capsules.add(inOrder([...delivery('a', 0), ...delivery('b', 100)]));

    capsules.update(20);

    // Two in the 20 s since the story began.
    expect(numbers.read(20_000).deliveredPerSecond).toBeCloseTo(0.1);
  });

  it('agrees with a recount of the events, once every capsule is home', () => {
    const numbers = new StoryNumbers(Infinity);
    const capsules = new StoryCapsules(10, ROUTES, undefined, numbers);
    const sim = new Simulator({ seed: 1 });
    const events: VizEvent[] = [];
    const playUntil = (from: number, to: number) => {
      for (let now = from; now <= to; now += 100) {
        const batch = sim.advance(now);
        events.push(...batch);
        capsules.add(batch);
        capsules.update(now / 1_000);
      }
    };
    playUntil(100, 5_000);
    sim.setEndpointBehaviour('bakery-accounts', 'down');
    playUntil(5_100, 90_000);

    const ended = (type: VizEvent['type']) =>
      events.filter((event) => event.type === type).length;
    const dead = ended('delivery.dead_lettered');
    const delivered = ended('attempt.succeeded');
    // No more events: the last capsules only have to finish their way.
    capsules.update(120);

    // Every endpoint has its share, and together they are what the bar shows.
    const each = Object.values(numbers.readByEndpoint(60_000));
    const all = numbers.read(60_000);
    const sum = (of: 'waiting' | 'dead' | 'deliveredPerSecond') =>
      each.reduce((total, endpoint) => total + endpoint[of], 0);
    expect(each).toHaveLength(6);
    expect(sum('waiting')).toBe(all.waiting);
    expect(sum('dead')).toBe(all.dead);
    expect(sum('deliveredPerSecond')).toBeCloseTo(all.deliveredPerSecond);

    expect(dead).toBeGreaterThan(5);
    expect(numbers.read(120_000).dead).toBe(dead);
    expect(numbers.read(120_000).successRate).toBeCloseTo(
      delivered / (delivered + dead),
    );
  });

  it('gives the captions of an outage their order, from the capsules alone', () => {
    const captions = new Captions(0);
    const capsules = new StoryCapsules(
      1_000,
      ROUTES,
      {
        hatch: () => {},
        circuit: (id, state) => captions.circuit(id, state),
        bin: () => {},
      },
      captions,
    );
    const sim = new Simulator({ seed: 1 });
    const told: string[] = [];
    const set = (behaviour: 'down' | 'healthy') => {
      sim.setEndpointBehaviour('bakery-accounts', behaviour);
      captions.behave('bakery-accounts', behaviour);
    };
    for (let now = 100; now <= 120_000; now += 100) {
      if (now === 5_000) set('down');
      if (now === 70_000) set('healthy');
      capsules.add(sim.advance(now));
      capsules.update(now / 1_000);
      const { kind } = captions.read(now);
      if (kind !== told.at(-1)) told.push(kind);
    }

    expect(told).toEqual([
      'start',
      'refused',
      'opened',
      // More than once: each cooldown is twice as long as the last.
      'stillDown',
      'dead',
      'repaired',
      'back',
    ]);
  });

  it('empties the place of one that is gone, and uses it again', () => {
    const capsules = new StoryCapsules(10, ROUTES);
    capsules.add(inOrder([...delivery('a', 0), ...delivery('b', 20_000)]));

    capsules.update(10);
    const { startS, durationS, code } = legIn(capsules, 0);
    expect(code).toBe(EMPTY);
    // Over long before any story begins.
    expect(startS + durationS).toBeLessThan(0);

    capsules.update(20);
    expect(legIn(capsules, 0).startS).toBe(20);
    expect(capsules.count).toBe(1);
  });

  it('draws no more than it has places for, and does not mix them up', () => {
    const capsules = new StoryCapsules(2, ROUTES);
    capsules.add(
      inOrder(['a', 'b', 'late'].flatMap((id, i) => delivery(id, i * 10))),
    );

    capsules.update(0.1);
    expect(capsules).toMatchObject({ count: 2, drawn: 2, live: 3 });
    expect(legIn(capsules, 1).startS).toBeCloseTo(0.01, 5);

    capsules.update(30);
    expect(capsules).toMatchObject({ drawn: 0, live: 0 });
  });

  it('gives each place its own seed, which the wobble needs', () => {
    const { styles } = new StoryCapsules(3, ROUTES);
    const seeds = [0, 1, 2].map((slot) => styles[slot * STYLE_STRIDE + 2]);

    expect(new Set(seeds).size).toBe(3);
  });

  it('starts empty with another story', () => {
    const capsules = new StoryCapsules(10, ROUTES);
    capsules.add(inOrder(delivery('a', 0, 60_000)));
    capsules.update(5);

    capsules.reset();

    expect(capsules.update(0)).toBe(true);
    expect(capsules.count).toBe(0);
    capsules.add(inOrder(delivery('b', 100)));
    capsules.update(0.1);
    expect(capsules).toMatchObject({ count: 1, drawn: 1 });
  });

  it('loses no place over a long story with trouble in it', () => {
    const simulator = new Simulator({ seed: 3 });
    simulator.setEndpointBehaviour('bakery-accounts', 'slow');
    simulator.setEndpointBehaviour('clinic-calendar', 'flaky');
    const capsules = new StoryCapsules(100, ROUTES);

    let most = 0;
    for (let ms = 0; ms < 300_000; ms += 100) {
      capsules.add(simulator.advance(ms));
      capsules.update(ms / 1_000);
      most = Math.max(most, capsules.live);
    }

    // Places are used again, or this would be over a thousand.
    expect(capsules.count).toBe(most);
    expect(most).toBeLessThan(60);
  });

  it('finds the chosen capsule by its key, not by its place', () => {
    const capsules = new StoryCapsules(10, ROUTES);
    capsules.add(inOrder([...delivery('a', 0), ...delivery('b', 3_000)]));
    capsules.update(0.1);
    const [first] = capsules.drawnLegs();
    expect(first?.key).toBe(capsuleKey({ deliveryId: 'a' }));
    capsules.chosen = first?.key ?? null;
    expect(capsules.chosenSlot).toBe(0);

    // The first one is gone, and the second has its place.
    capsules.update(3.1);
    const after = [...capsules.drawnLegs()];
    expect(after.map(({ key, slot }) => ({ key, slot }))).toEqual([
      { key: capsuleKey({ deliveryId: 'b' }), slot: 0 },
    ]);
    expect(capsules.chosenSlot).toBeUndefined();
  });
});
