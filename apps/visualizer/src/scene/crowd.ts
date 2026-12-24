import { Vector3 } from 'three';
import type { Leg, Pose } from '../engine/leg.js';
import { createRandom } from '../simulator/random.js';
import { poseOnRoute } from './route.js';

/** What makes a capsule of the crowd different from the others. */
export interface CrowdMember {
  /** How long ago it started, in seconds, when the scene appears. */
  ahead: number;
  /** Which way it keeps from its route, and how far: from 0 to 1. */
  offset: Vector3;
  /** How bright it is, from 0 to 1. */
  tint: number;
}

/**
 * How far apart in time two capsules start, in seconds. No simple fraction of
 * a trip, so that they do not end up in the same few places.
 */
const GAP = (1 + Math.sqrt(5)) / 2;

/** The brightness of the darkest one. */
const DARKEST = 0.45;

/** The first `count` capsules of a crowd that is always the same. */
export function crowdOf(count: number): CrowdMember[] {
  const random = createRandom(1);
  return Array.from({ length: count }, (_, i) => ({
    ahead: i * GAP,
    offset: pointInBall(random),
    tint: DARKEST + (1 - DARKEST) * random(),
  }));
}

/**
 * Where one of the crowd is: on the route, moved aside by its own offset.
 * `spread` is how far the furthest are moved, in world units. Written into
 * `pose`.
 */
export function poseInCrowd(
  legs: readonly Leg[],
  { ahead, offset }: CrowdMember,
  spread: number,
  seconds: number,
  pose: Pose,
): void {
  poseOnRoute(legs, seconds + ahead, pose);
  pose.position.addScaledVector(offset, spread);
}

/** Anywhere in a ball of radius 1, every part of it equally likely. */
function pointInBall(random: () => number): Vector3 {
  // Slices of a sphere of the same height have the same area, so an even
  // height and an even angle give an even direction.
  const y = 2 * random() - 1;
  const angle = 2 * Math.PI * random();
  const around = Math.sqrt(1 - y * y);
  // There is more room further out: without the root they crowd in the middle.
  const radius = Math.cbrt(random());
  return new Vector3(
    around * Math.cos(angle),
    y,
    around * Math.sin(angle),
  ).multiplyScalar(radius);
}
