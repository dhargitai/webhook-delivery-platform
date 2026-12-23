import type { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { tubeCurve } from '../scene/tube-curve.js';
import { tubesOf } from '../scene/tubes.js';
import { LAYOUT } from './layout.js';
import { BUILDING } from './proportions.js';
import { TUBES } from './tubes.js';

const PATHS = tubesOf(LAYOUT).map(({ id, from, to, lanes }) => ({
  id,
  radius: TUBES.radius[lanes],
  points: tubeCurve(from, to, TUBES.handle).getSpacedPoints(100),
}));

/** The radius of the circle that the sharpest bend is a part of. */
function sharpestBend(points: readonly Vector3[]): number {
  const bends = points.slice(2).map((next, i) => {
    const before = points[i + 1]!.clone().sub(points[i]!);
    const after = next.clone().sub(points[i + 1]!);
    // On a circle, the distance covered is the radius times the angle turned.
    return after.length() / before.angleTo(after);
  });
  return Math.min(...bends);
}

function closest(a: readonly Vector3[], b: readonly Vector3[]): number {
  return Math.min(...a.map((p) => Math.min(...b.map((q) => p.distanceTo(q)))));
}

describe('TUBES', () => {
  it('fit inside the hatch of every building', () => {
    const width = 2 * TUBES.radius[2];
    const tooSmall = LAYOUT.filter(
      ({ role, size: [w, h] }) =>
        role === 'building' &&
        (w * BUILDING.hatchWidth < width || h * BUILDING.hatchHeight < width),
    );

    expect(tooSmall.map(({ id }) => id)).toEqual([]);
  });

  it('are as thick as the loop where they join it', () => {
    const loop = LAYOUT.find(({ role }) => role === 'loop');

    expect(2 * TUBES.radius[1]).toBeCloseTo(loop!.size[1]);
  });

  it('are nowhere thicker than their bends allow, or they would fold', () => {
    const folded = PATHS.filter(
      ({ points, radius }) => sharpestBend(points) <= radius,
    );

    expect(folded.map(({ id }) => id)).toEqual([]);
  });

  it('do not touch each other', () => {
    const touching = PATHS.flatMap((a, i) =>
      PATHS.slice(i + 1)
        .filter((b) => closest(a.points, b.points) <= a.radius + b.radius)
        .map((b) => `${a.id} and ${b.id}`),
    );

    expect(touching).toEqual([]);
  });
});
