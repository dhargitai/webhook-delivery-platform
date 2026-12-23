import { type Leg, type Pose, poseOnLeg } from '../engine/leg.js';

/**
 * Where a capsule is that takes the same legs over and over, one after the
 * other. Written into `pose`.
 *
 * From one leg to the next it jumps: the objects in between hide that.
 */
export function poseOnRoute(
  legs: readonly Leg[],
  seconds: number,
  pose: Pose,
): void {
  const total = legs.reduce((sum, { duration }) => sum + duration, 0);
  const last = legs.at(-1);
  if (last === undefined || !(total > 0)) {
    throw new RangeError('a route needs a leg that takes time');
  }

  let left = seconds % total;
  for (const leg of legs) {
    if (left < leg.duration) return poseOnLeg(leg, left, pose);
    left -= leg.duration;
  }
  // Only rounding gets here: a hair past the end of the last leg.
  poseOnLeg(last, last.duration, pose);
}
