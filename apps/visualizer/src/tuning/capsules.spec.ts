import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { even } from '../engine/easing.js';
import { type Leg, poseOnLeg } from '../engine/leg.js';
import { tubeCurve } from '../scene/tube-curve.js';
import { tubesOf } from '../scene/tubes.js';
import { CAPSULES } from './capsules.js';
import { LAYOUT } from './layout.js';
import { TUBES } from './tubes.js';

const RADIUS = CAPSULES.size / 2;

/** How far any part of a capsule gets from the middle of a tube. */
function furthestOut(
  path: readonly Vector3[],
  center: Vector3,
  direction: Vector3,
): number {
  // A capsule is a line with a skin: what is furthest out is one of its ends.
  const half = (CAPSULES.size * (CAPSULES.length - 1)) / 2;
  const ends = [-half, half].map((along) =>
    center.clone().addScaledVector(direction, along),
  );
  return Math.max(
    ...ends.map(
      (end) => RADIUS + Math.min(...path.map((p) => p.distanceTo(end))),
    ),
  );
}

describe('CAPSULES', () => {
  it('stay inside every tube, in their lane and in every bend', () => {
    const outside = tubesOf(LAYOUT).filter(({ from, to, lanes }) => {
      const curve = tubeCurve(from, to, TUBES.handle);
      const path = curve.getSpacedPoints(300);
      const leg: Leg = {
        curve,
        lane: lanes === 2 ? CAPSULES.lane : 0,
        duration: 1,
        easing: even,
      };
      // Not at the ends, where a part of the capsule is inside an object.
      const steps = Array.from({ length: 31 }, (_, i) => 0.1 + (i / 30) * 0.8);
      return steps.some((progress) => {
        const pose = {
          position: new Vector3(),
          direction: new Vector3(),
          scale: 0,
        };
        poseOnLeg(leg, progress, pose);
        const reach = furthestOut(path, pose.position, pose.direction);
        return reach > TUBES.radius[lanes];
      });
    });

    expect(outside.map(({ id }) => id)).toEqual([]);
  });

  it('do not touch when they pass each other', () => {
    expect(2 * CAPSULES.lane).toBeGreaterThan(CAPSULES.size);
  });
});
