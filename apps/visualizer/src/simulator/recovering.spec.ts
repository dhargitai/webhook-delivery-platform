import { describe, expect, it } from 'vitest';
import { callEndpoint } from './behaviour.js';
import { createRandom } from './random.js';
import { Simulator } from './simulator.js';
import { WORLD } from './world.js';

const TARGET = 'bakery-accounts';

describe('a recovering endpoint', () => {
  it.each([
    [0, 1, 1],
    [5_000, 0.7, 0.8],
    [10_000, 0.45, 0.55],
    [15_000, 0.2, 0.3],
    [20_000, 0, 0],
    [60_000, 0, 0],
  ])(
    '%i ms after it began, fails between %d and %d of its calls',
    (sinceMs, least, most) => {
      const [endpoint] = WORLD.tenants[0]?.endpoints ?? [];
      if (endpoint === undefined) throw new Error('no endpoint to call');
      const random = createRandom(1);
      const calls = Array.from({ length: 2_000 }, () =>
        callEndpoint(endpoint, 'recovering', sinceMs, random),
      );
      const failed = calls.filter((call) => !call.ok);

      expect(failed.length / calls.length).toBeGreaterThanOrEqual(least);
      expect(failed.length / calls.length).toBeLessThanOrEqual(most);
      for (const call of failed) {
        expect(call).toMatchObject({ reason: 'http_error', status: 503 });
      }
    },
  );

  it('recovers from the moment it is told to, not from the start of the story', () => {
    const sim = new Simulator({ seed: 1 });
    sim.advance(60_000);
    sim.setEndpointBehaviour(TARGET, 'recovering');

    const results = sim
      .advance(63_000)
      .filter(
        (event) =>
          (event.type === 'attempt.failed' ||
            event.type === 'attempt.succeeded') &&
          event.endpointId === TARGET,
      );

    expect(results.some((event) => event.type === 'attempt.failed')).toBe(true);
  });

  // The page sends every endpoint's behaviour again when one of them changes.
  it('does not start over when told the same again', () => {
    const outcomes = Array.from({ length: 20 }, (_, seed) => {
      const sim = new Simulator({ seed });
      sim.setEndpointBehaviour(TARGET, 'recovering');
      sim.advance(19_000);
      sim.setEndpointBehaviour(TARGET, 'recovering');
      sim.advance(20_000);
      // Calls already under way may still end badly; those that start may not.
      const events = sim.advance(40_000);
      const started = new Set(
        events.flatMap((event) =>
          event.type === 'attempt.started' && event.endpointId === TARGET
            ? [`${event.deliveryId} ${event.attempt}`]
            : [],
        ),
      );
      const failed = events.filter(
        (event) =>
          event.type === 'attempt.failed' &&
          started.has(`${event.deliveryId} ${event.attempt}`),
      );
      return { started: started.size, failed: failed.length };
    });

    expect(outcomes.reduce((sum, o) => sum + o.started, 0)).toBeGreaterThan(50);
    expect(outcomes.filter((o) => o.failed > 0)).toEqual([]);
  });
});
