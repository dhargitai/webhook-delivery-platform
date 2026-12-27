import { type Leg, type Pose, poseOnLeg } from '../engine/leg.js';

/**
 * Which leg a capsule is on that takes the same ones over and over, one after
 * the other, and how many seconds ago it started that leg.
 */
export function legAt(
  legs: readonly Leg[],
  seconds: number,
): { index: number; elapsed: number } {
  const total = legs.reduce((sum, { duration }) => sum + duration, 0);
  const last = legs.at(-1);
  if (last === undefined || !(total > 0)) {
    throw new RangeError('a route needs a leg that takes time');
  }

  let elapsed = seconds % total;
  for (const [index, { duration }] of legs.entries()) {
    if (elapsed < duration) return { index, elapsed };
    elapsed -= duration;
  }
  // Only rounding gets here: a hair past the end of the last leg.
  return { index: legs.length - 1, elapsed: last.duration };
}

/**
 * Where a capsule is that takes the same legs over and over. Written into
 * `pose`.
 *
 * From one leg to the next it jumps: the objects in between hide that.
 */
export function poseOnRoute(
  legs: readonly Leg[],
  seconds: number,
  pose: Pose,
): void {
  const { index, elapsed } = legAt(legs, seconds);
  const leg = legs[index];
  if (leg !== undefined) poseOnLeg(leg, elapsed, pose);
}
