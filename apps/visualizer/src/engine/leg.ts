import { type Curve, Vector3 } from 'three';
import type { Easing } from './easing.js';

/** One trip of a capsule through one tube. Times are in seconds. */
export interface Leg {
  curve: Curve<Vector3>;
  /**
   * Which part of the curve it covers, as shares of its length: all of it if
   * not given. From 1 to 0 is the way back, as a refused capsule goes. On a
   * ring, 2.5 is two and a half times round.
   */
  from?: number;
  to?: number;
  /**
   * How far to the right of the middle to keep, in world units. Capsules that
   * go opposite ways then use opposite sides, as on a road.
   */
  lane: number;
  duration: number;
  easing: Easing;
  /** How long it takes to grow to its full size at the start. */
  appear?: number;
  /** How long it takes to shrink to nothing before the end. */
  disappear?: number;
}

/** How a capsule stands in the scene. */
export interface Pose {
  position: Vector3;
  /** Which way it goes, 1 long. */
  direction: Vector3;
  /** From 0, not there, to 1. */
  scale: number;
}

const UP = new Vector3(0, 1, 0);
/** Kept, so that a call for every frame makes no garbage. */
const right = new Vector3();

/**
 * Where a capsule is, `seconds` after it started a leg. Before the start it
 * waits there, and after the end it stays there. Written into `pose`.
 *
 * It depends on nothing but its arguments, so the vertex shader can do the
 * same for thousands of capsules.
 */
export function poseOnLeg(
  { curve, from = 0, to = 1, lane, duration, easing, appear, disappear }: Leg,
  seconds: number,
  pose: Pose,
): void {
  const time = clamp(seconds, duration);
  const travelled = clamp(easing(time / duration), 1);
  const covered = from + (to - from) * travelled;
  // The end of a tube is 1, and has to stay that.
  const along = covered > 1 ? covered % 1 : covered;

  const { position, direction } = pose;
  // By distance: `getPoint` would hurry through some parts of a curve.
  curve.getPointAt(along, position);
  curve.getTangentAt(along, direction);
  if (to < from) direction.negate();
  if (lane !== 0) {
    // The cross product is at a right angle to both. Straight up or down there
    // is no right hand side, so only tubes that never point there have lanes.
    right.crossVectors(direction, UP).normalize();
    position.addScaledVector(right, lane);
  }

  pose.scale = Math.min(
    appear ? clamp(time / appear, 1) : 1,
    disappear ? clamp((duration - time) / disappear, 1) : 1,
  );
}

function clamp(value: number, max: number): number {
  return Math.min(max, Math.max(0, value));
}
