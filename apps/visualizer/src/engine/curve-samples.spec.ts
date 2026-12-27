import { CubicBezierCurve3, LineCurve3, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { pointInSamples, sampleCurves } from './curve-samples.js';

const STRAIGHT = new LineCurve3(new Vector3(0, 0, 0), new Vector3(8, 0, 0));
/** Bends twice, and is slow at its ends when it is followed by `t`. */
const BENT = new CubicBezierCurve3(
  new Vector3(-4, 1, 5),
  new Vector3(-4, 4, 5),
  new Vector3(-1, 0, 4),
  new Vector3(-1, 0, 1.5),
);

const at = (samples: ReturnType<typeof sampleCurves>, row: number, u: number) =>
  pointInSamples(samples, row, u, new Vector3());

/** The furthest that the samples are from the real curve, in world units. */
function worstGap(perCurve: number): number {
  const samples = sampleCurves([STRAIGHT, BENT], perCurve);
  let worst = 0;
  for (let i = 0; i <= 1_000; i++) {
    const gap = at(samples, 1, i / 1_000).distanceTo(
      BENT.getPointAt(i / 1_000),
    );
    worst = Math.max(worst, gap);
  }
  return worst;
}

describe('sampleCurves', () => {
  it('holds each curve in a row of its own, from its first point to its last', () => {
    const samples = sampleCurves([STRAIGHT, BENT], 16);

    expect(at(samples, 0, 0).distanceTo(STRAIGHT.v1)).toBeCloseTo(0, 5);
    expect(at(samples, 0, 1).distanceTo(STRAIGHT.v2)).toBeCloseTo(0, 5);
    expect(at(samples, 1, 0).distanceTo(BENT.v0)).toBeCloseTo(0, 5);
    expect(at(samples, 1, 1).distanceTo(BENT.v3)).toBeCloseTo(0, 5);
  });

  it('goes by distance, so that a capsule keeps its speed', () => {
    expect(worstGap(64)).toBeLessThan(0.005);
  });

  it('cuts the corners when there are too few', () => {
    expect(worstGap(4)).toBeGreaterThan(0.1);
  });

  it('knows which way each curve goes at each of its points', () => {
    const { directions } = sampleCurves([STRAIGHT, BENT], 5);

    const second = new Vector3().fromArray(directions, 1 * 4);
    expect(second.distanceTo(new Vector3(1, 0, 0))).toBeCloseTo(0, 5);
    // The last point of the second row, where the curve bends the most: from
    // its neighbours alone the direction would be well off.
    const last = new Vector3().fromArray(directions, (5 + 4) * 4);
    expect(last.angleTo(BENT.getTangentAt(1))).toBeLessThan(0.001);
  });

  it('refuses a single sample, which has no neighbour to go to', () => {
    expect(() => sampleCurves([STRAIGHT], 1)).toThrow(RangeError);
  });
});

describe('pointInSamples', () => {
  it('mixes the two neighbours', () => {
    const samples = sampleCurves([STRAIGHT], 5);

    expect(at(samples, 0, 0.3).x).toBeCloseTo(2.4, 5);
  });

  it('stays at the ends of its row when it is asked for more', () => {
    const samples = sampleCurves([STRAIGHT, BENT], 8);

    expect(at(samples, 0, 1.2).x).toBeCloseTo(8, 5);
    expect(at(samples, 1, -0.2).distanceTo(BENT.v0)).toBeCloseTo(0, 5);
  });
});
