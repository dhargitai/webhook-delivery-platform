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

/** Failures of a real call, not of an attempt that waited too long to make one. */
const failedCalls = (events: VizEvent[]) =>
  ofType(events, 'attempt.failed').filter((e) => e.reason !== 'circuit_open');

describe('a failing endpoint', () => {
  it.each([
    ['down', 'network_error', undefined],
    ['error500', 'http_error', 500],
  ] as const)(
    '%s fails every call with %s, and no other endpoint',
    (behaviour, reason, status) => {
      const events = simulator({ [TARGET]: behaviour }).advance(MINUTE);
      const failed = failedCalls(events);

      expect(failed.length).toBeGreaterThanOrEqual(10);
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
    const failed = failedCalls(events).length;
    const succeeded = ofType(events, 'attempt.succeeded').filter(
      (event) => event.endpointId === TARGET,
    ).length;

    expect(failed / (failed + succeeded)).toBeGreaterThan(0.1);
    expect(failed / (failed + succeeded)).toBeLessThan(0.3);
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
    // Those that ended: one that made no call has no start.
    const attemptsOf = (story: DeliveryEvent[]) =>
      story.flatMap((event) =>
        event.type === 'attempt.failed' || event.type === 'attempt.succeeded'
          ? [event.attempt]
          : [],
      );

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
        Math.max(3_500, Math.round((base * jitter) / TIME_SCALE)),
      ),
    );
    const events = simulator({ [TARGET]: 'down' }).advance(5 * MINUTE);
    const lastTier = new Set<number>();

    for (const story of stories(events)) {
      for (const [index, event] of story.entries()) {
        if (event.type !== 'retry.scheduled') continue;
        expect(event.tier).toBe(event.nextAttempt - 2);
        expect(allowed[event.tier]).toContain(event.delayMs);
        if (event.tier === 6) lastTier.add(event.delayMs);
        // Called, parked, or failed without a call: due at that moment.
        const next = story[index + 1];
        if (next) expect(next.at).toBe(event.at + event.delayMs);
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

describe('the circuit breaker', () => {
  const circuitOf = (events: VizEvent[], endpointId: string) =>
    ofType(events, 'circuit.changed').filter(
      (event) => event.endpointId === endpointId,
    );

  it('never opens while every endpoint is healthy', () => {
    const events = simulator({}).advance(10 * MINUTE);

    expect(ofType(events, 'circuit.changed')).toEqual([]);
    expect(ofType(events, 'delivery.parked')).toEqual([]);
  });

  it('seldom opens for a flaky endpoint, which is a nuisance and not an outage', () => {
    const minutes = 60;
    const opened = ofType(
      simulator(everyEndpoint('flaky')).advance(minutes * MINUTE),
      'circuit.changed',
    ).filter((event) => event.state === 'open').length;

    expect(opened / (minutes * ENDPOINTS.length)).toBeLessThan(0.35);
  });

  it.each(ENDPOINTS)('opens for %s alone once it is down', (endpointId) => {
    const events = simulator({ [endpointId]: 'down' }).advance(MINUTE);
    const changed = ofType(events, 'circuit.changed');

    expect(changed[0]).toMatchObject({ endpointId, state: 'open' });
    expect(changed.every((e) => e.endpointId === endpointId)).toBe(true);
  });

  it('stops the calls while open, then lets a single probe through', () => {
    const events = simulator({ [TARGET]: 'down' }).advance(5 * MINUTE);
    const calls = ofType(events, 'attempt.started').filter(
      (event) => event.endpointId === TARGET,
    );
    const changes = circuitOf(events, TARGET);

    expect(changes.length).toBeGreaterThan(5);
    for (const [index, change] of changes.entries()) {
      const next = changes[index + 1];
      if (!next) break;
      const between = calls.filter(
        (call) => call.seq > change.seq && call.seq < next.seq,
      );
      expect(between).toHaveLength(change.state === 'half_open' ? 1 : 0);
    }
  });

  it('parks a delivery with its attempt number, for a bounded time per attempt', () => {
    const events = simulator({ [TARGET]: 'down' }).advance(5 * MINUTE);
    const parked = ofType(events, 'delivery.parked');

    expect(parked.length).toBeGreaterThan(20);
    for (const story of stories(events)) {
      let waited = 0;
      let expected = 1;
      for (const event of story) {
        if (event.type === 'delivery.parked') {
          expect(event.reason).toBe('circuit_open');
          waited += event.delayMs;
        }
        if (event.type === 'attempt.started') {
          expect(event.attempt).toBe(expected);
        }
        if (event.type === 'retry.scheduled') {
          expected = event.nextAttempt;
          waited = 0;
        }
        // The platform's 40 s, divided by the breaker's 6. It is checked
        // before a wait, so the last one may end a little past it.
        expect(waited).toBeLessThanOrEqual(6_667 + 500);
      }
    }
  });

  it('counts an attempt as failed, without a call, when the wait would be too long', () => {
    const events = simulator({ [TARGET]: 'down' }).advance(5 * MINUTE);
    const uncalled = ofType(events, 'attempt.failed').filter(
      (event) => event.reason === 'circuit_open',
    );
    const started = new Set(
      ofType(events, 'attempt.started').map(
        (event) => `${event.deliveryId} ${event.attempt}`,
      ),
    );

    expect(uncalled.length).toBeGreaterThan(20);
    for (const event of uncalled) {
      expect(event.latencyMs).toBe(0);
      expect(event.status).toBeUndefined();
      expect(started.has(`${event.deliveryId} ${event.attempt}`)).toBe(false);
    }
  });

  it('closes after the endpoint recovers, and what was parked gets through', () => {
    const sim = simulator({ [TARGET]: 'down' });
    const events = sim.advance(12_000);
    expect(circuitOf(events, TARGET).at(-1)?.state).toBe('open');
    sim.setEndpointBehaviour(TARGET, 'healthy');
    events.push(...sim.advance(2 * MINUTE));
    const parked = stories(events).filter((s) => has(s, 'delivery.parked'));

    expect(circuitOf(events, TARGET).at(-1)?.state).toBe('closed');
    expect(parked.length).toBeGreaterThan(3);
    for (const story of parked) {
      expect(story.at(-1)?.type).toBe('attempt.succeeded');
    }
  });
});
