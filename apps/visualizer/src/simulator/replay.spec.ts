import { describe, expect, it } from 'vitest';
import { parseVizEvent, type VizEvent } from '../contract/viz-event.js';
import { Simulator } from './simulator.js';

const MINUTE = 60_000;
const TARGET = 'bakery-accounts';

type DeliveryEvent = Extract<VizEvent, { deliveryId: string }>;
type DeadLetter = Extract<VizEvent, { type: 'delivery.dead_lettered' }>;

/** A story in which `TARGET` was down until a delivery to it was given up on. */
function storyWithDeadLetter() {
  const sim = new Simulator({ seed: 1 });
  sim.setEndpointBehaviour(TARGET, 'down');
  const events = sim.advance(MINUTE);
  const dead = events.find(
    (event): event is DeadLetter => event.type === 'delivery.dead_lettered',
  );
  if (dead === undefined) throw new Error('nothing was dead-lettered');
  return { sim, events, dead };
}

const replaysIn = (events: VizEvent[]) =>
  events.filter(
    (event): event is DeliveryEvent =>
      'replayId' in event && event.replayId !== undefined,
  );

const outline = (events: DeliveryEvent[]) =>
  events.map((event) =>
    'attempt' in event ? `${event.type} ${event.attempt}` : event.type,
  );

describe('replaying a dead letter', () => {
  it('takes the same delivery through the whole route again, from attempt 1', () => {
    const { sim, dead } = storyWithDeadLetter();
    sim.setEndpointBehaviour(TARGET, 'healthy');
    // Long enough for the circuit to have closed again.
    sim.advance(3 * MINUTE);

    sim.replay(dead.deliveryId);
    const events = sim.advance(4 * MINUTE);
    const replayed = replaysIn(events);

    expect(outline(replayed)).toEqual([
      'delivery.replayed',
      'delivery.created',
      'attempt.started 1',
      'attempt.succeeded 1',
    ]);
    const { deliveryId, eventId, tenantId, endpointId } = dead;
    for (const event of replayed) {
      expect(event).toMatchObject({
        deliveryId,
        eventId,
        tenantId,
        endpointId,
        replayId: replayed[0]?.replayId,
      });
    }
    // Fanned out again, not sent straight from the bin to the endpoint.
    expect(replayed[1]?.at).toBeGreaterThan(replayed[0]?.at ?? Number.NaN);
    expect(events.map(parseVizEvent).filter((r) => !r.ok)).toEqual([]);
  });

  it('gives each replay an id of its own', () => {
    const { sim, dead } = storyWithDeadLetter();
    sim.replay(dead.deliveryId);
    sim.replay(dead.deliveryId);

    const ids = replaysIn(sim.advance(2 * MINUTE))
      .filter((event) => event.type === 'delivery.replayed')
      .map((event) => event.replayId);

    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });

  it('ends in the dead-letter queue again while the endpoint is still down', () => {
    const { sim, dead } = storyWithDeadLetter();
    sim.replay(dead.deliveryId);

    const last = replaysIn(sim.advance(4 * MINUTE)).at(-1);

    expect(last).toMatchObject({
      type: 'delivery.dead_lettered',
      deliveryId: dead.deliveryId,
      attempts: 8,
    });
  });

  it('keeps events numbered without a gap, at whole ms, wherever the clock stood', () => {
    const { sim, events, dead } = storyWithDeadLetter();
    events.push(...sim.advance(MINUTE + 0.7));
    sim.replay(dead.deliveryId);
    events.push(...sim.advance(2 * MINUTE));

    expect(replaysIn(events).length).toBeGreaterThan(0);
    expect(events.map((event) => event.seq)).toEqual(
      events.map((_, index) => index + 1),
    );
    const times = events.map((event) => event.at);
    expect(times.filter((at) => !Number.isInteger(at))).toEqual([]);
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it('is refused for a delivery that was not given up on', () => {
    const { sim, events } = storyWithDeadLetter();
    const delivered = events.find(
      (event) => event.type === 'attempt.succeeded',
    );
    if (delivered?.type !== 'attempt.succeeded') throw new Error('none');

    expect(() => sim.replay(delivered.deliveryId)).toThrow(RangeError);
    expect(() => sim.replay('nothing')).toThrow(RangeError);
  });
});
