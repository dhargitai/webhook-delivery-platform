import { CubicBezierCurve3, LineCurve3, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { pointOnRoute } from './route.js';

/** 4 long, then a gap, then 2 long. */
const FIRST = new LineCurve3(new Vector3(0, 0, 0), new Vector3(4, 0, 0));
const SECOND = new LineCurve3(new Vector3(10, 0, 0), new Vector3(10, 2, 0));

const at = (distance: number) =>
  pointOnRoute([FIRST, SECOND], distance, new Vector3()).toArray();

describe('pointOnRoute', () => {
  it('covers equal distances in equal times, also where the tube bends', () => {
    // Up and then sideways, like the tube of a station.
    const bent = new CubicBezierCurve3(
      new Vector3(0, 0, 0),
      new Vector3(0, 1.6, 0),
      new Vector3(2.5, 1, 0),
      new Vector3(4, 1, 0),
    );
    const step = bent.getLength() / 20;
    const points = Array.from({ length: 20 }, (_, i) =>
      pointOnRoute([bent], i * step, new Vector3()),
    );

    const covered = points.slice(1).map((p, i) => p.distanceTo(points[i]!));

    for (const distance of covered) {
      // A straight line between two points of a bend is a little shorter.
      expect(distance / step).toBeGreaterThan(0.99);
      expect(distance / step).toBeLessThan(1.01);
    }
  });

  it('goes on in the next tube with what is left of the distance', () => {
    expect(at(3)).toEqual([3, 0, 0]);
    expect(at(5)).toEqual([10, 1, 0]);
  });

  it('starts over after the last tube', () => {
    expect(at(6)).toEqual([0, 0, 0]);
    expect(at(6 + 5)).toEqual([10, 1, 0]);
  });

  it('refuses a route without length, which has no point to give', () => {
    expect(() => pointOnRoute([], 1, new Vector3())).toThrow(RangeError);
  });
});
