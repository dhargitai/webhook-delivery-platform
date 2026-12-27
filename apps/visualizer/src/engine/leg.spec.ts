import { CubicBezierCurve3, LineCurve3, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { even, reversed, suction } from './easing.js';
import { type Leg, poseOnLeg } from './leg.js';

const LINE = new LineCurve3(new Vector3(0, 0, 0), new Vector3(4, 0, 0));
/** Up and then sideways, like the tube of a station. */
const BENT = new CubicBezierCurve3(
  new Vector3(0, 0, 0),
  new Vector3(0, 1.6, 0),
  new Vector3(2.5, 1, 0),
  new Vector3(4, 1, 0),
);

/** 4 long, in 2 seconds. */
const PLAIN: Leg = { curve: LINE, lane: 0, duration: 2, easing: even };

function poseAt(leg: Leg, seconds: number) {
  const pose = { position: new Vector3(), direction: new Vector3(), scale: 0 };
  poseOnLeg(leg, seconds, pose);
  return pose;
}

function expectClose(actual: Vector3, expected: [number, number, number]) {
  actual.toArray().forEach((value, axis) => {
    expect(value).toBeCloseTo(expected[axis]!);
  });
}

describe('poseOnLeg', () => {
  // The shader of stage 3 has to give the same poses: start, middle and end.
  it.each<[string, Leg, number, [number, number, number], number]>([
    ['at its start', PLAIN, 0, [0, 0, 0], 1],
    ['halfway', PLAIN, 1, [2, 0, 0], 1],
    ['at its end', PLAIN, 2, [4, 0, 0], 1],
    ['before it starts', PLAIN, -1, [0, 0, 0], 1],
    ['long after it ended', PLAIN, 9, [4, 0, 0], 1],
    // Outside its time an easing would move the capsule again.
    [
      'before it is pulled away',
      { ...PLAIN, easing: suction(0.5) },
      -0.5,
      [0, 0, 0],
      1,
    ],
    [
      'after it came to rest',
      { ...PLAIN, easing: reversed(suction(0.5)) },
      2.5,
      [4, 0, 0],
      1,
    ],
    ['in its lane', { ...PLAIN, lane: 0.1 }, 1, [2, 0, 0.1], 1],
    // Half of the time speeding up: 1/4 of the time covers 1/12 of the way.
    ['speeding up', { ...PLAIN, easing: suction(0.5) }, 0.5, [1 / 3, 0, 0], 1],
    [
      'slowing down',
      { ...PLAIN, easing: reversed(suction(0.5)) },
      1.5,
      [4 - 1 / 3, 0, 0],
      1,
    ],
    ['half appeared', { ...PLAIN, appear: 0.2 }, 0.1, [0.2, 0, 0], 0.5],
    ['half gone', { ...PLAIN, disappear: 0.2 }, 1.9, [3.8, 0, 0], 0.5],
  ])('is in the right place %s', (_, leg, seconds, position, scale) => {
    const pose = poseAt(leg, seconds);

    expectClose(pose.position, position);
    expectClose(pose.direction, [1, 0, 0]);
    expect(pose.scale).toBeCloseTo(scale);
  });

  it('is not there yet at the start, and gone at the end', () => {
    const leg = { ...PLAIN, appear: 0.2, disappear: 0.2 };

    expect(poseAt(leg, 0).scale).toBe(0);
    expect(poseAt(leg, 1).scale).toBe(1);
    expect(poseAt(leg, 2).scale).toBe(0);
  });

  it('covers equal distances in equal times, also where the tube bends', () => {
    const leg = { ...PLAIN, curve: BENT, duration: 20 };
    const step = BENT.getLength() / 20;
    const points = Array.from({ length: 21 }, (_, i) => poseAt(leg, i));

    const covered = points
      .slice(1)
      .map(({ position }, i) => position.distanceTo(points[i]!.position));

    for (const distance of covered) {
      // A straight line between two points of a bend is a little shorter.
      expect(distance / step).toBeGreaterThan(0.99);
      expect(distance / step).toBeLessThan(1.01);
    }
  });

  it('points to where the capsule goes next', () => {
    const leg = { ...PLAIN, curve: BENT };

    for (const seconds of [0.2, 0.8, 1.6]) {
      const { position, direction } = poseAt(leg, seconds);
      const ahead = poseAt(leg, seconds + 0.005).position.sub(position);

      expect(direction.length()).toBeCloseTo(1);
      expect(direction.angleTo(ahead)).toBeLessThan(0.02);
    }
  });

  it('runs a tube from its end to its start, facing that way', () => {
    const back = poseAt({ ...PLAIN, from: 1, to: 0 }, 0.5);

    expectClose(back.position, [3, 0, 0]);
    expectClose(back.direction, [-1, 0, 0]);
  });

  it('covers a part of a tube, and rests where that ends', () => {
    const part = { ...PLAIN, from: 0.25, to: 0.75 };

    expectClose(poseAt(part, 0).position, [1, 0, 0]);
    expectClose(poseAt(part, 1).position, [2, 0, 0]);
    expectClose(poseAt(part, 9).position, [3, 0, 0]);
  });

  it('goes round more than once on a path that is a ring', () => {
    const laps = { ...PLAIN, from: 0.5, to: 2.5 };

    // The line stands for a ring here: past its end it begins again.
    expectClose(poseAt(laps, 0.25).position, [3, 0, 0]);
    expectClose(poseAt(laps, 0.75).position, [1, 0, 0]);
    expectClose(poseAt(laps, 2).position, [2, 0, 0]);
  });

  it('keeps its spot across a ring, to the right and above', () => {
    const leg = { ...PLAIN, spot: { right: 0.2, above: 0.1 } };

    expectClose(poseAt(leg, 0).position, [0, 0.1, 0.2]);
    expectClose(poseAt(leg, 1).position, [2, 0.1, 0.2]);
  });

  it('moves to its spot at the end of the way in, and back on the way out', () => {
    const spot = { right: 0.2, above: 0.1 };
    const into: Leg = { ...PLAIN, spot, merge: { at: 'end', share: 0.5 } };
    const out: Leg = { ...PLAIN, spot, merge: { at: 'start', share: 0.5 } };

    expectClose(poseAt(into, 1).position, [2, 0, 0]);
    expectClose(poseAt(into, 1.5).position, [3, 0.05, 0.1]);
    expectClose(poseAt(into, 2).position, [4, 0.1, 0.2]);
    expectClose(poseAt(out, 0).position, [0, 0.1, 0.2]);
    expectClose(poseAt(out, 0.5).position, [1, 0.05, 0.1]);
    expectClose(poseAt(out, 1).position, [2, 0, 0]);
  });

  it('turns back without a jump: it swings over into the other lane', () => {
    const there: Leg = { ...PLAIN, lane: 0.1, from: 0, to: 0.5 };
    const back: Leg = { ...PLAIN, lane: 0.1, from: 0.5, to: 0, turn: 0.5 };
    const stopped = poseAt(there, 2);
    const turning = poseAt(back, 0);

    expectClose(stopped.position, [2, 0, 0.1]);
    expectClose(turning.position, [2, 0, 0.1]);
    // It is pulled back as it is, so it still faces the way it came.
    expectClose(turning.direction, [1, 0, 0]);
    expectClose(poseAt(back, 0.5).position, [1.5, 0, 0]);
    expectClose(poseAt(back, 1).position, [1, 0, -0.1]);
    expectClose(poseAt(back, 2).position, [0, 0, -0.1]);
  });

  it('faces forwards when it goes nowhere', () => {
    const { position, direction } = poseAt({ ...PLAIN, from: 1, to: 1 }, 1);

    expectClose(position, [4, 0, 0]);
    expectClose(direction, [1, 0, 0]);
  });

  it('keeps to the right, so the two directions use opposite sides', () => {
    const leg = { ...PLAIN, lane: 0.1 };

    // Seen from above, with x to the right, z points down: going right, the
    // right hand side is down.
    expectClose(poseAt(leg, 1).position, [2, 0, 0.1]);
    expectClose(poseAt({ ...leg, from: 1, to: 0 }, 1).position, [2, 0, -0.1]);
  });
});
