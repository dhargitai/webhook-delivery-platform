import { describe, expect, it } from 'vitest';
import type { VizEvent } from '../contract/viz-event.js';
import { Simulator } from './simulator.js';
import { StoryRunner } from './story-runner.js';

/** The visitor's clock need not start at 0, and does not in a browser. */
const START = 5_000_000;

/** A runner, and a way to let `ms` of the visitor's time pass at 10 ticks a second. */
function start() {
  const runner = new StoryRunner({ seed: 1, startedAt: START });
  let now = START;
  const pass = (ms: number): VizEvent[] => {
    const events: VizEvent[] = [];
    for (const until = now + ms; now < until;) {
      now += 100;
      events.push(...runner.tick(now));
    }
    return events;
  };
  /** One late tick after `ms` of silence. */
  const sleep = (ms: number): VizEvent[] => {
    now += ms;
    return runner.tick(now);
  };
  return { runner, pass, sleep };
}

const storyUntil = (ms: number) => new Simulator({ seed: 1 }).advance(ms);

describe('StoryRunner', () => {
  it('plays the story in step with the visitor at first', () => {
    const { pass } = start();

    const events = pass(10_000);

    expect(events.length).toBeGreaterThan(20);
    expect(events).toEqual(storyUntil(10_000));
  });

  it.each([0.5, 4])('plays it %s times as fast when told to', (speed) => {
    const { runner, pass } = start();
    runner.handle({ type: 'setSpeed', speed });

    expect(pass(10_000)).toEqual(storyUntil(10_000 * speed));
  });

  it('stands still at speed 0, then goes on from where it stopped', () => {
    const { runner, pass } = start();
    const before = pass(5_000);
    runner.handle({ type: 'setSpeed', speed: 0 });
    expect(pass(60_000)).toEqual([]);
    runner.handle({ type: 'setSpeed', speed: 1 });

    expect([...before, ...pass(5_000)]).toEqual(storyUntil(10_000));
  });

  it('tells its own time, which a pause and the speed change', () => {
    const { runner, pass } = start();
    runner.handle({ type: 'setSpeed', speed: 4 });
    pass(1_000);
    expect(runner.time).toEqual({ now: 4_000, speed: 4 });

    runner.handle({ type: 'setSpeed', speed: 0 });
    pass(1_000);
    expect(runner.time).toEqual({ now: 4_000, speed: 0 });
  });

  it('skips what it slept through, beyond a second, instead of catching up', () => {
    const { pass, sleep } = start();
    const events = pass(5_000);

    events.push(...sleep(3_600_000));

    expect(events).toEqual(storyUntil(6_000));
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses a speed of %s',
    (speed) => {
      const { runner } = start();

      expect(() => runner.handle({ type: 'setSpeed', speed })).toThrow(
        RangeError,
      );
    },
  );

  it('breaks an endpoint, and replays what that killed, when told to', () => {
    const { runner, pass } = start();
    runner.handle({
      type: 'setEndpointBehaviour',
      endpointId: 'bakery-accounts',
      behaviour: 'down',
    });
    const dead = pass(60_000).find(
      (event) => event.type === 'delivery.dead_lettered',
    );
    if (dead?.type !== 'delivery.dead_lettered') throw new Error('none dead');

    runner.handle({ type: 'replay', deliveryId: dead.deliveryId });

    expect(pass(100)).toContainEqual(
      expect.objectContaining({
        type: 'delivery.replayed',
        deliveryId: dead.deliveryId,
      }),
    );
  });

  it('stays quiet until told what to send, or to start the traffic', () => {
    const runner = new StoryRunner({
      seed: 1,
      isQuiet: true,
      startedAt: START,
    });
    let now = START;
    const published = (seconds: number) => {
      let count = 0;
      for (let i = 0; i < seconds; i++) {
        now += 1_000;
        const events = runner.tick(now);
        count += events.filter(({ type }) => type === 'event.published').length;
      }
      return count;
    };
    expect(published(20)).toBe(0);

    runner.handle({
      type: 'send',
      tenantId: 'clinic',
      eventType: 'visit.booked',
    });
    expect(published(20)).toBe(1);

    runner.handle({ type: 'startTraffic' });
    expect(published(20)).toBeGreaterThan(10);
  });
});
