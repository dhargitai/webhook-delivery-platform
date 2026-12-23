import type { Curve, Vector3 } from 'three';

/**
 * Where a capsule is once it has travelled `distance` along the tubes of a
 * route, one after the other. After the last it starts over. The point is
 * written into `target`, so a call for every frame makes no garbage.
 *
 * From one tube to the next it jumps: the objects in between hide that.
 */
export function pointOnRoute(
  tubes: readonly Curve<Vector3>[],
  distance: number,
  target: Vector3,
): Vector3 {
  // A curve works its length out once and remembers it.
  const total = tubes.reduce((sum, tube) => sum + tube.getLength(), 0);
  const last = tubes.at(-1);
  if (last === undefined || total === 0) {
    throw new RangeError('a route needs a tube with a length');
  }

  let left = distance % total;
  for (const tube of tubes) {
    const length = tube.getLength();
    // By distance: `getPoint` would hurry through some parts of a curve.
    if (left < length) return tube.getPointAt(left / length, target);
    left -= length;
  }
  // Only rounding gets here: a hair past the end of the last tube.
  return last.getPointAt(1, target);
}
