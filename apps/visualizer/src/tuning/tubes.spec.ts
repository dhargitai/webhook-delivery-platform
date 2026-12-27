import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { poseOnLeg } from '../engine/leg.js';
import { RING_SPOTS, ringSpot } from '../engine/ring-spot.js';
import { even } from '../engine/easing.js';
import { curveRows } from '../scene/curve-rows.js';
import { tubeCurve } from '../scene/tube-curve.js';
import { tubesOf } from '../scene/tubes.js';
import { CAPSULES } from './capsules.js';
import { LAYOUT } from './layout.js';
import { BUILDING } from './proportions.js';
import { TUBES } from './tubes.js';

const PATHS = tubesOf(LAYOUT).map(({ id, from, to, lanes }) => ({
  id,
  radius: TUBES.radius[lanes],
  points: tubeCurve(from, to, TUBES.handle).getSpacedPoints(100),
}));

const LOOP = LAYOUT.find(({ role }) => role === 'loop')!;
/** The radius of its glass. */
const RING = LOOP.size[1] / 2;
const RING_PATH = curveRows(LAYOUT, TUBES.handle).find(
  ({ id }) => id === LOOP.id,
)!.curve;
const RING_POINTS = RING_PATH.getSpacedPoints(200);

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

  it('do not touch the loop, but for the two that lead there', () => {
    const touching = PATHS.filter(
      ({ points, radius }) => closest(points, RING_POINTS) <= radius + RING,
    );

    expect(touching.map(({ id }) => id)).toEqual([
      'sorter:out:loop>loop:in',
      'loop:out>sorter:in:loop',
    ]);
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

describe('the loop', () => {
  const thin = CAPSULES.size / 2;

  it('has room for capsules side by side', () => {
    expect(CAPSULES.spot).toBeGreaterThan(CAPSULES.size);
    expect(CAPSULES.spot + thin).toBeLessThanOrEqual(RING);
  });

  it.each([
    ['end', 'sorter:out:loop>loop:in'],
    ['start', 'loop:out>sorter:in:loop'],
  ] as const)(
    'keeps a capsule inside the glass at the %s of a tube',
    (at, id) => {
      const { from, to } = tubesOf(LAYOUT).find((tube) => tube.id === id)!;
      const curve = tubeCurve(from, to, TUBES.handle);
      const pose = {
        position: new Vector3(),
        direction: new Vector3(),
        scale: 1,
      };

      for (let n = 0; n < RING_SPOTS; n++) {
        const spot = ringSpot((n + 0.5) / RING_SPOTS, CAPSULES.spot);
        const merge = { at, share: CAPSULES.merge };
        const leg = { curve, lane: 0, duration: 1, easing: even, spot, merge };
        for (let time = 0; time <= 1; time += 0.02) {
          poseOnLeg(leg, time, pose);
          const inTube = pose.position.distanceTo(curve.getPointAt(time));
          const inRing = closest([pose.position], RING_POINTS);
          // In either of the two: they overlap where the tube joins the ring.
          const out = Math.min(inTube - TUBES.radius[1], inRing - RING) + thin;
          expect(out).toBeLessThan(0.005);
        }
      }
    },
  );
});
