import { CubicBezierCurve3, LineCurve3, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { type Leg, placeOnRoute } from './route.js';

/** 4 long, then a gap, then 2 long. */
const FIRST = new LineCurve3(new Vector3(0, 0, 0), new Vector3(4, 0, 0));
const SECOND = new LineCurve3(new Vector3(10, 0, 0), new Vector3(10, 0, 2));
/** Up and then sideways, like the tube of a station. */
const BENT = new CubicBezierCurve3(
  new Vector3(0, 0, 0),
  new Vector3(0, 1.6, 0),
  new Vector3(2.5, 1, 0),
  new Vector3(4, 1, 0),
);

function place(legs: readonly Leg[], distance: number) {
  const pose = { position: new Vector3(), direction: new Vector3() };
  placeOnRoute(legs, distance, pose);
  return pose;
}

function expectClose(actual: Vector3, expected: [number, number, number]) {
  actual.toArray().forEach((value, axis) => {
    expect(value).toBeCloseTo(expected[axis]!);
  });
}

describe('placeOnRoute', () => {
  it('covers equal distances in equal times, also where the tube bends', () => {
    const step = BENT.getLength() / 20;
    const points = Array.from(
      { length: 20 },
      (_, i) => place([{ curve: BENT, lane: 0 }], i * step).position,
    );

    const covered = points.slice(1).map((p, i) => p.distanceTo(points[i]!));

    for (const distance of covered) {
      // A straight line between two points of a bend is a little shorter.
      expect(distance / step).toBeGreaterThan(0.99);
      expect(distance / step).toBeLessThan(1.01);
    }
  });

  it('goes on in the next tube with what is left, and starts over after the last', () => {
    const legs = [
      { curve: FIRST, lane: 0 },
      { curve: SECOND, lane: 0 },
    ];

    expectClose(place(legs, 3).position, [3, 0, 0]);
    expectClose(place(legs, 5).position, [10, 0, 1]);
    expectClose(place(legs, 6).position, [0, 0, 0]);
    expectClose(place(legs, 6 + 5).position, [10, 0, 1]);
  });

  it('points to where the capsule goes next', () => {
    const legs = [{ curve: BENT, lane: 0 }];

    for (const distance of [0.5, 1.5, 3]) {
      const { position, direction } = place(legs, distance);
      const ahead = place(legs, distance + 0.01).position.sub(position);

      expect(direction.length()).toBeCloseTo(1);
      expect(direction.angleTo(ahead)).toBeLessThan(0.02);
    }
  });

  it('runs a tube from its end to its start, facing that way', () => {
    const back = place([{ curve: FIRST, lane: 0, backwards: true }], 1);

    expectClose(back.position, [3, 0, 0]);
    expectClose(back.direction, [-1, 0, 0]);
  });

  it('keeps to the right, so the two directions use opposite sides', () => {
    const lane = 0.1;
    const out = place([{ curve: FIRST, lane }], 1);
    const back = place([{ curve: FIRST, lane, backwards: true }], 3);

    // Seen from above, with x to the right, z points down: going right, the
    // right hand side is down.
    expectClose(out.position, [1, 0, 0.1]);
    expectClose(back.position, [1, 0, -0.1]);
  });

  it('refuses a route without length, which has no place to give', () => {
    expect(() => place([], 1)).toThrow(RangeError);
  });
});
