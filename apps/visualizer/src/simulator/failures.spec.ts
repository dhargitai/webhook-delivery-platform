import { describe, expect, it } from 'vitest';
import { parseVizEvent, type VizEvent } from '../contract/viz-event.js';
import type { EndpointBehaviour } from './behaviour.js';
import { Simulator } from './simulator.js';
import { WORLD } from './world.js';

const MINUTE = 60_000;
const TIME_SCALE = 2_000;
const TARGET = 'bakery-accounts';
const ENDPOINTS = WORLD.tenants.flatMap(({ endpoints }) =>
  endpoints.map(({ id }) => id),
);

type DeliveryEvent = Extract<VizEvent, { deliveryId: string }>;

function simulator(behaviours: Record<string, EndpointBehaviour>, seed = 1) {
  const sim = new Simulator({ seed, timeScale: TIME_SCALE });
  for (const [endpointId, behaviour] of Object.entries(behaviours)) {
    sim.setEndpointBehaviour(endpointId, behaviour);
  }
  return sim;
}

const everyEndpoint = (behaviour: EndpointBehaviour) =>
  Object.fromEntries(ENDPOINTS.map((id) => [id, behaviour]));

/** Each delivery's events, in order. */
function stories(events: VizEvent[]): DeliveryEvent[][] {
  const byDelivery = new Map<string, DeliveryEvent[]>();
  for (const event of events) {
    if (!('deliveryId' in event)) continue;
    const story = byDelivery.get(event.deliveryId);
    if (story) story.push(event);
    else byDelivery.set(event.deliveryId, [event]);
  }
  return [...byDelivery.values()];
}

const has = (story: DeliveryEvent[], type: VizEvent['type']) =>
  story.some((event) => event.type === type);

function ofType<T extends VizEvent['type']>(events: VizEvent[], type: T) {
  return events.filter(
    (event): event is Extract<VizEvent, { type: T }> => event.type === type,
  );
}

describe('a failing endpoint', () => {
  it.each([
    ['down', 'network_error', undefined],
    ['error500', 'http_error', 500],
  ] as const)(
    '%s fails every call with %s, and no other endpoint',
    (behaviour, reason, status) => {
      const events = simulator({ [TARGET]: behaviour }).advance(MINUTE);
      const failed = ofType(events, 'attempt.failed');

      expect(failed.length).toBeGreaterThan(20);
      for (const event of failed) {
        expect(event).toMatchObject({ endpointId: TARGET, reason });
        expect(event.status).toBe(status);
      }
      expect(
        ofType(events, 'attempt.succeeded').map((e) => e.endpointId),
      ).not.toContain(TARGET);
    },
  );

  it('flaky fails some calls and not others', () => {
    const events = simulator({ [TARGET]: 'flaky' }).advance(5 * MINUTE);
    const failed = ofType(events, 'attempt.failed').length;
    const succeeded = ofType(events, 'attempt.succeeded').filter(
      (event) => event.endpointId === TARGET,
    ).length;

    // Below the half that opens a circuit on the platform.
    expect(failed / (failed + succeeded)).toBeGreaterThan(0.2);
    expect(failed / (failed + succeeded)).toBeLessThan(0.5);
  });

  it("slow takes seconds, and times out at the platform's 10 s", () => {
    const events = simulator(everyEndpoint('slow')).advance(10 * MINUTE);
    const succeeded = ofType(events, 'attempt.succeeded');
    const failed = ofType(events, 'attempt.failed');
    const latencies = succeeded
      .map((event) => event.latencyMs)
      .sort((a, b) => a - b);

    expect(latencies[latencies.length >> 1]).toBeGreaterThan(2_000);
    expect(latencies.at(-1)).toBeLessThan(10_000);
    expect(failed.length).toBeGreaterThan(5);
    for (const event of failed) {
      expect(event).toMatchObject({ reason: 'timeout', latencyMs: 10_000 });
    }
    expect(failed.length).toBeLessThan(succeeded.length / 5);
  });

  it('refuses a behaviour for an endpoint it does not have', () => {
    expect(() => simulator({ nowhere: 'down' })).toThrow(RangeError);
  });
});

describe('retries', () => {
  const MIXED: Record<string, EndpointBehaviour> = {
    'bakery-kitchen': 'flaky',
    'bakery-accounts': 'down',
    'bookshop-warehouse': 'error500',
    'bookshop-newsletter': 'slow',
  };

  it('end every delivery in one success or the dead-letter queue, and nothing follows', () => {
    const events = simulator(MIXED).advance(5 * MINUTE);
    const old = stories(events).filter(([first]) => (first?.at ?? 0) < MINUTE);
    const isEnd = (event: DeliveryEvent) =>
      event.type === 'attempt.succeeded' ||
      event.type === 'delivery.dead_lettered';

    expect(old.length).toBeGreaterThan(50);
    expect(old.some((story) => has(story, 'delivery.dead_lettered'))).toBe(
      true,
    );
    for (const story of old) {
      expect(story.filter(isEnd)).toEqual(story.slice(-1));
    }
  });

  it('count attempts without a gap, and give up after exactly 8', () => {
    const all = stories(simulator(MIXED).advance(5 * MINUTE));
    const attemptsOf = (story: DeliveryEvent[]) =>
      ofType(story, 'attempt.started').map((event) => event.attempt);

    for (const story of all) {
      expect(attemptsOf(story)).toEqual(attemptsOf(story).map((_, i) => i + 1));
    }
    const dead = all.filter((story) => has(story, 'delivery.dead_lettered'));
    expect(dead.length).toBeGreaterThan(20);
    for (const story of dead) {
      expect(attemptsOf(story)).toHaveLength(8);
      expect(story.at(-1)).toMatchObject({ attempts: 8 });
    }
  });

  it("wait as long as the platform's schedule and jitter say, then start", () => {
    // The platform's base delays, before scaling, written out on purpose.
    const bases = [
      5_000, 30_000, 300_000, 1_800_000, 7_200_000, 18_000_000, 36_000_000,
    ];
    const allowed = bases.map((base) =>
      [0.8, 1, 1.2].map((jitter) =>
        Math.max(500, Math.round((base * jitter) / TIME_SCALE)),
      ),
    );
    const events = simulator({ [TARGET]: 'down' }).advance(5 * MINUTE);
    const lastTier = new Set<number>();

    for (const story of stories(events)) {
      const starts = ofType(story, 'attempt.started');
      for (const retry of ofType(story, 'retry.scheduled')) {
        expect(retry.tier).toBe(retry.nextAttempt - 2);
        expect(allowed[retry.tier]).toContain(retry.delayMs);
        if (retry.tier === 6) lastTier.add(retry.delayMs);
        const next = starts.find((e) => e.attempt === retry.nextAttempt);
        if (next) expect(next.at).toBe(retry.at + retry.delayMs);
      }
    }
    expect([...lastTier].sort((a, b) => a - b)).toEqual([
      14_400, 18_000, 21_600,
    ]);
  });

  it('bring what was waiting through once the endpoint recovers', () => {
    const sim = simulator({ [TARGET]: 'down' });
    const events = sim.advance(10_000);
    sim.setEndpointBehaviour(TARGET, 'healthy');
    events.push(...sim.advance(2 * MINUTE));
    const hit = stories(events).filter((story) => has(story, 'attempt.failed'));

    expect(hit.length).toBeGreaterThan(5);
    for (const story of hit) {
      expect(story.at(-1)?.type).toBe('attempt.succeeded');
    }
  });

  it('tell the same story for the same seed and changes, in steps of any size', () => {
    const story = (stepMs: number) => {
      const sim = simulator(MIXED);
      const events: VizEvent[] = [];
      const runTo = (from: number, to: number) => {
        for (let now = from; now < to; now += stepMs) {
          events.push(...sim.advance(now));
        }
        events.push(...sim.advance(to));
      };
      runTo(0, 20_000);
      sim.setEndpointBehaviour(TARGET, 'healthy');
      runTo(20_000, MINUTE);
      return events;
    };

    expect(story(16.7)).toEqual(story(MINUTE));
    expect(ofType(story(MINUTE), 'attempt.failed').length).toBeGreaterThan(20);
  });

  it('emit only events the contract accepts', () => {
    const events = simulator(MIXED).advance(5 * MINUTE);

    expect(ofType(events, 'delivery.dead_lettered').length).toBeGreaterThan(0);
    expect(events.map(parseVizEvent).filter((r) => !r.ok)).toEqual([]);
  });
});
