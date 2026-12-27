import { describe, expect, it } from 'vitest';
import { capsuleKey, type VizEvent } from '../contract/viz-event.js';
import { StoryCapsules } from '../scene/story-capsules.js';
import { storyRoutes } from '../scene/story-routes.js';
import { Simulator } from '../simulator/simulator.js';
import { CAPSULES } from '../tuning/capsules.js';
import { TUBES } from '../tuning/tubes.js';
import { CapsuleHistories } from './capsule-histories.js';

const REF = {
  deliveryId: 'dlv-1',
  eventId: 'evt-1',
  tenantId: 'bakery',
  endpointId: 'bakery-accounts',
};
const KEY = capsuleKey(REF);

type Told = VizEvent extends infer E
  ? E extends VizEvent
    ? Omit<E, 'v' | 'seq'>
    : never
  : never;

function setUp() {
  const histories = new CapsuleHistories();
  const event = (told: Told) => ({ v: 1, seq: 0, ...told }) as VizEvent;
  histories.add([
    event({
      type: 'event.published',
      at: 0,
      eventId: 'evt-1',
      tenantId: 'bakery',
      eventType: 'order.paid',
    }),
  ]);
  return {
    histories,
    reach: (told: Told) => {
      const happened = event(told);
      if ('deliveryId' in happened) histories.reached(KEY, happened);
    },
  };
}

const created = { type: 'delivery.created', at: 50, ...REF } as const;

describe('CapsuleHistories', () => {
  it('has every attempt, whether a call was made or not', () => {
    const { histories, reach } = setUp();
    reach(created);
    reach({ type: 'attempt.started', at: 60, ...REF, attempt: 1 });
    expect(histories.of(KEY)).toEqual({
      eventType: 'order.paid',
      tenantId: 'bakery',
      endpointId: 'bakery-accounts',
      attempts: [],
      now: { is: 'on its way', attempt: 1 },
    });

    reach({
      type: 'attempt.failed',
      at: 200,
      ...REF,
      attempt: 1,
      reason: 'http_error',
      status: 503,
      latencyMs: 140,
    });
    // On its way back, until it is in the loop.
    expect(histories.of(KEY)?.now).toEqual({ is: 'failed', attempt: 1 });
    reach({
      type: 'retry.scheduled',
      at: 200,
      ...REF,
      nextAttempt: 2,
      delayMs: 3_500,
      tier: 0,
    });
    expect(histories.of(KEY)?.now).toEqual({
      is: 'waiting',
      for: 'retry',
      attempt: 2,
      untilMs: 3_700,
    });
    reach({
      type: 'delivery.parked',
      at: 3_700,
      ...REF,
      reason: 'circuit_open',
      delayMs: 3_500,
    });
    // It uses up no attempt, so the next one is still the second.
    expect(histories.of(KEY)?.now).toEqual({
      is: 'waiting',
      for: 'circuit_open',
      attempt: 2,
      untilMs: 7_200,
    });
    reach({
      type: 'attempt.failed',
      at: 7_200,
      ...REF,
      attempt: 2,
      reason: 'circuit_open',
      latencyMs: 0,
    });
    reach({ type: 'delivery.dead_lettered', at: 7_200, ...REF, attempts: 2 });

    expect(histories.of(KEY)).toMatchObject({
      attempts: [
        { attempt: 1, reason: 'http_error', status: 503, latencyMs: 140 },
        { attempt: 2, reason: 'circuit_open' },
      ],
      now: { is: 'dead', attempts: 2 },
    });
  });

  it('forgets a capsule that is gone, but not while it is looked at', () => {
    const { histories, reach } = setUp();
    reach(created);
    histories.end(KEY);
    expect(histories.of(KEY)).toBeUndefined();

    reach(created);
    histories.watched = KEY;
    histories.end(KEY);
    expect(histories.of(KEY)).toBeDefined();

    histories.watched = null;
    expect(histories.of(KEY)).toBeUndefined();
  });

  it('keeps one that is still on its way when nobody looks any more', () => {
    const { histories, reach } = setUp();
    reach(created);
    histories.watched = KEY;
    histories.watched = null;

    expect(histories.of(KEY)).toBeDefined();
  });

  it('is never ahead of what the scene shows, and misses nothing', () => {
    const simulator = new Simulator({ seed: 3 });
    simulator.setEndpointBehaviour('bakery-accounts', 'down');
    const histories = new CapsuleHistories();
    const answered = new Map<string, number>();
    const inBin = new Map<string, number>();
    const seen = { delivered: 0, dead: 0 };
    let now = 0;
    const capsules = new StoryCapsules(
      1_000,
      storyRoutes({
        handle: TUBES.handle,
        speed: CAPSULES.speed,
        pull: CAPSULES.suction,
        kick: CAPSULES.kick,
        lineGap: CAPSULES.lineGap,
      }),
      undefined,
      {
        begin: (key, leg) => {
          if (leg.kind === 'accept') answered.set(key, leg.startMs);
          if (leg.kind === 'drop') inBin.set(key, leg.startMs + leg.durationMs);
        },
        reached: (key, event) => {
          expect(event.at).toBeLessThanOrEqual(now);
          histories.reached(key, event);
        },
        end: (key) => {
          const history = histories.of(key);
          if (history?.now.is === 'delivered') {
            seen.delivered++;
            expect(answered.has(key)).toBe(true);
          } else {
            seen.dead++;
            expect(history?.now).toEqual({ is: 'dead', attempts: 8 });
            expect(inBin.get(key)).toBeLessThanOrEqual(now);
          }
          // One line for each attempt, in order, and none left out.
          expect(history?.attempts.map(({ attempt }) => attempt)).toEqual(
            history?.attempts.map((_, i) => i + 1),
          );
          if (history?.now.is === 'dead') {
            expect(history.attempts).toHaveLength(8);
          }
          histories.end(key);
        },
      },
    );
    for (now = 0; now <= 80_000; now += 100) {
      const events = simulator.advance(now);
      histories.add(events);
      capsules.add(events);
      capsules.update(now / 1_000);
      for (const { key, leg } of capsules.drawnLegs()) {
        const is = histories.of(key)?.now.is;
        // In the loop it waits, and on the way to a building it does not.
        if (leg.kind === 'deliver') expect(is).toBe('on its way');
        if (is === 'delivered') expect(leg.kind).toBe('accept');
      }
    }
    expect(seen.delivered).toBeGreaterThan(100);
    expect(seen.dead).toBeGreaterThan(20);
  });
});
