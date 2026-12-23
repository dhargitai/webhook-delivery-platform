import { type Curve, Vector3 } from 'three';

/** One tube on the way of a capsule. */
export interface Leg {
  curve: Curve<Vector3>;
  /** From its end to its start, as a refused capsule goes. */
  backwards?: boolean;
  /**
   * How far to the right of the middle to keep, in world units. Capsules that
   * go opposite ways then use opposite sides, as on a road.
   */
  lane: number;
}

/** Where a capsule is, and which way it goes. */
export interface Pose {
  position: Vector3;
  /** 1 long. */
  direction: Vector3;
}

const UP = new Vector3(0, 1, 0);
/** Kept, so that a call for every frame makes no garbage. */
const right = new Vector3();

/**
 * Where a capsule is once it has travelled `distance` along its legs, one after
 * the other. After the last it starts over. Written into `pose`.
 *
 * From one leg to the next it jumps: the objects in between hide that.
 */
export function placeOnRoute(
  legs: readonly Leg[],
  distance: number,
  pose: Pose,
): void {
  // A curve works its length out once and remembers it.
  const total = legs.reduce((sum, { curve }) => sum + curve.getLength(), 0);
  const last = legs.at(-1);
  if (last === undefined || total === 0) {
    throw new RangeError('a route needs a tube with a length');
  }

  let left = distance % total;
  for (const leg of legs) {
    const length = leg.curve.getLength();
    if (left < length) return placeOnLeg(leg, left / length, pose);
    left -= length;
  }
  // Only rounding gets here: a hair past the end of the last tube.
  placeOnLeg(last, 1, pose);
}

function placeOnLeg(
  { curve, backwards = false, lane }: Leg,
  progress: number,
  { position, direction }: Pose,
): void {
  const along = backwards ? 1 - progress : progress;
  // By distance: `getPoint` would hurry through some parts of a curve.
  curve.getPointAt(along, position);
  curve.getTangentAt(along, direction);
  if (backwards) direction.negate();
  if (lane === 0) return;
  // The cross product is at a right angle to both. Straight up or down there
  // is no right hand side, so only tubes that never point there have lanes.
  right.crossVectors(direction, UP).normalize();
  position.addScaledVector(right, lane);
}
