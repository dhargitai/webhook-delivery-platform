import { describe, expect, it } from 'vitest';
import { parseVizEvent, type VizEvent } from '../contract/viz-event.js';
import { Simulator } from './simulator.js';
import { WORLD } from './world.js';

const MINUTE = 60_000;

const run = (seed: number, untilMs = MINUTE) =>
  new Simulator({ seed }).advance(untilMs);

function ofType<T extends VizEvent['type']>(events: VizEvent[], type: T) {
  return events.filter(
    (event): event is Extract<VizEvent, { type: T }> => event.type === type,
  );
}

describe('Simulator', () => {
  it('tells the same story for the same seed, and another for another', () => {
    const story = run(1);

    expect(story.length).toBeGreaterThan(100);
    expect(run(1)).toEqual(story);
    expect(run(2)).not.toEqual(story);
  });

  it('tells it whatever the size of the steps, so not by frame rate', () => {
    const simulator = new Simulator({ seed: 1 });
    const inSteps: VizEvent[] = [];
    for (let now = 0; now < MINUTE; now += 16.7) {
      inSteps.push(...simulator.advance(now));
    }
    inSteps.push(...simulator.advance(MINUTE));

    expect(inSteps).toEqual(run(1));
  });

  it('numbers events without a gap, in time order, none past the moment asked for', () => {
    const events = run(1);
    const times = events.map((event) => event.at);

    expect(events.length).toBeGreaterThan(100);
    expect(events.map((event) => event.seq)).toEqual(
      events.map((_, index) => index + 1),
    );
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(Math.max(...times)).toBeLessThanOrEqual(MINUTE);
  });

  it('emits only events the contract accepts', () => {
    const results = run(1).map(parseVizEvent);

    expect(results.length).toBeGreaterThan(100);
    expect(results.filter((result) => !result.ok)).toEqual([]);
  });

  it('sends each event once to every endpoint of its tenant that subscribes to it', () => {
    const events = run(1);
    // The last events of the run may not have been fanned out yet.
    const published = ofType(events, 'event.published').filter(
      (event) => event.at < MINUTE - 1_000,
    );
    const created = ofType(events, 'delivery.created');

    expect(published.length).toBeGreaterThan(20);
    for (const { eventId, tenantId, eventType } of published) {
      const tenant = WORLD.tenants.find(({ id }) => id === tenantId);
      const subscribers = tenant?.endpoints
        .filter((endpoint) => endpoint.eventTypes.includes(eventType))
        .map((endpoint) => endpoint.id);
      expect(
        created
          .filter((delivery) => delivery.eventId === eventId)
          .map((delivery) => delivery.endpointId),
      ).toEqual(subscribers);
    }
  });

  it('takes each delivery through one attempt that starts, then succeeds', () => {
    const byDelivery = new Map<string, string[]>();
    for (const event of run(1)) {
      if (!('deliveryId' in event)) continue;
      const types = byDelivery.get(event.deliveryId) ?? [];
      byDelivery.set(event.deliveryId, [...types, event.type]);
    }

    const whole = ['delivery.created', 'attempt.started', 'attempt.succeeded'];
    const stories = [...byDelivery.values()];
    // One still on its way at the end has told only the start of its story.
    for (const types of stories) {
      expect(types).toEqual(whole.slice(0, types.length));
    }
    expect(
      stories.filter((types) => types.length === whole.length).length,
    ).toBeGreaterThan(stories.length * 0.9);
  });

  it('brings traffic to every endpoint within the first minute', () => {
    const reached = new Set(
      ofType(run(1), 'delivery.created').map((event) => event.endpointId),
    );

    expect([...reached].sort()).toEqual(
      WORLD.tenants
        .flatMap((tenant) => tenant.endpoints.map(({ id }) => id))
        .sort(),
    );
  });

  it('reports how long the call took as its latency', () => {
    const events = run(1);
    const startedAt = new Map(
      ofType(events, 'attempt.started').map((e) => [e.deliveryId, e.at]),
    );
    const succeeded = ofType(events, 'attempt.succeeded');

    expect(succeeded.length).toBeGreaterThan(20);
    for (const { deliveryId, at, latencyMs } of succeeded) {
      expect(at - (startedAt.get(deliveryId) ?? Number.NaN)).toBe(latencyMs);
    }
  });

  it('refuses to go back in time', () => {
    const simulator = new Simulator({ seed: 1 });
    simulator.advance(1_000);

    expect(() => simulator.advance(999)).toThrow(RangeError);
  });

  describe('when it is quiet', () => {
    const quiet = () => new Simulator({ seed: 1, isQuiet: true });

    it('sends only what it is told to, to everyone who subscribed', () => {
      const simulator = quiet();
      expect(simulator.advance(10_000.4)).toEqual([]);

      simulator.send('bakery', 'order.placed');
      const events = simulator.advance(MINUTE);

      expect(ofType(events, 'event.published')).toHaveLength(1);
      expect(
        ofType(events, 'attempt.succeeded')
          .map(({ endpointId }) => endpointId)
          .sort(),
      ).toEqual(['bakery-accounts', 'bakery-kitchen']);
      // The clock stood between two whole ms, where nothing happens.
      expect(events.filter(({ at }) => !Number.isInteger(at))).toEqual([]);
    });

    it('goes on with the usual traffic of everyone when told to', () => {
      const simulator = quiet();
      simulator.advance(10_000.4);

      simulator.startTraffic();
      const events = simulator.advance(MINUTE);

      const published = ofType(events, 'event.published');
      expect(published.length).toBeGreaterThan(50);
      expect(new Set(published.map(({ tenantId }) => tenantId)).size).toBe(3);
      expect(events.filter(({ at }) => !Number.isInteger(at))).toEqual([]);
    });

    it('does not double the traffic when told twice, or without a reason', () => {
      const busy = new Simulator({ seed: 1 });
      busy.startTraffic();
      expect(busy.advance(MINUTE)).toEqual(run(1));

      const twice = quiet();
      twice.startTraffic();
      twice.startTraffic();
      expect(twice.advance(MINUTE)).toEqual(run(1));
    });

    it('sends nothing for someone who does not exist', () => {
      expect(() => quiet().send('nobody', 'order.paid')).toThrow(/nobody/);
    });
  });
});
