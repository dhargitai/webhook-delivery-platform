import { LineCurve3, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { even } from '../engine/easing.js';
import type { Leg } from '../engine/leg.js';
import { legCode } from '../engine/leg-shader.js';
import { type Journey, LoopingLegs } from './looping-legs.js';

const LINE = new LineCurve3(new Vector3(), new Vector3(1, 0, 0));
const leg = (duration: number): Leg => ({
  curve: LINE,
  lane: 0,
  duration,
  easing: even,
});

/** 4 seconds through row 7, then 2 seconds back through row 9. */
const JOURNEY: Journey = {
  stops: [
    { row: 7, code: legCode({ rest: 'start', lanes: 1 }) },
    { row: 9, code: legCode({ rest: 'end', lanes: 2, backwards: true }) },
  ],
  legs: [leg(4), leg(2)],
  ahead: 0,
};

/** Start, duration, row and code of a capsule. */
const written = (legs: LoopingLegs, index: number) =>
  Array.from(legs.data.subarray(index * 4, index * 4 + 4));

describe('LoopingLegs', () => {
  it('writes the leg that a capsule is on, and since when', () => {
    const legs = new LoopingLegs([JOURNEY, { ...JOURNEY, ahead: 5 }]);

    legs.update(1);

    expect(written(legs, 0)).toEqual([0, 4, 7, JOURNEY.stops[0]!.code]);
    // The other one is 6 seconds in, which is once round: it starts over.
    expect(written(legs, 1)).toEqual([1, 4, 7, JOURNEY.stops[0]!.code]);
  });

  it('writes nothing until a leg is over, and then only that one', () => {
    const legs = new LoopingLegs([JOURNEY, { ...JOURNEY, ahead: 1 }]);
    expect(legs.update(0)).toBe(2);

    expect(legs.update(2.9)).toBe(0);
    expect(legs.update(3)).toBe(1);

    expect(written(legs, 0)[2]).toBe(7);
    expect(written(legs, 1)).toEqual([3, 2, 9, JOURNEY.stops[1]!.code]);
  });

  it('starts over when time does, as it does with another story', () => {
    const legs = new LoopingLegs([JOURNEY]);
    legs.update(600);

    expect(legs.update(1)).toBe(1);

    expect(written(legs, 0)).toEqual([0, 4, 7, JOURNEY.stops[0]!.code]);
  });

  it('catches up after a long pause, such as a hidden tab', () => {
    const legs = new LoopingLegs([JOURNEY]);
    legs.update(0);

    // 100 rounds and 5 seconds later.
    expect(legs.update(605)).toBe(1);

    expect(written(legs, 0)).toEqual([604, 2, 9, JOURNEY.stops[1]!.code]);
  });
});
