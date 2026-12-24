import {
  type Curve,
  DataTexture,
  FloatType,
  RGBAFormat,
  type Vector3,
} from 'three';

/** Points along some curves, laid out as the pixels of an image. */
export interface CurveSamples {
  /**
   * 4 numbers per point: x, y and z in world units, then a 1 that nothing
   * uses, because a GPU stores pixels in fours. A row per curve.
   */
  data: Float32Array<ArrayBuffer>;
  /**
   * Which way the curve goes at each of those points, laid out in the same
   * way. Each is 1 long.
   */
  directions: Float32Array<ArrayBuffer>;
  /** How many points a curve has: the width of the image. */
  perCurve: number;
  /** How many curves there are: its height. */
  rows: number;
}

/** Numbers per point. */
const STRIDE = 4;

/**
 * Takes `perCurve` points from each curve, the same distance apart. A shader
 * cannot work out a curve, but it can look up a point.
 */
export function sampleCurves(
  curves: readonly Curve<Vector3>[],
  perCurve: number,
): CurveSamples {
  if (!Number.isInteger(perCurve) || perCurve < 2) {
    throw new RangeError(`a curve needs 2 samples or more, got ${perCurve}`);
  }
  const data = new Float32Array(curves.length * perCurve * STRIDE);
  const directions = new Float32Array(data.length);
  curves.forEach((curve, row) => {
    for (let column = 0; column < perCurve; column++) {
      // One step fewer than there are points: both ends get one.
      const share = column / (perCurve - 1);
      const start = (row * perCurve + column) * STRIDE;
      // By distance, not by `t`, or a capsule would not keep its speed.
      curve.getPointAt(share).toArray(data, start);
      curve.getTangentAt(share).toArray(directions, start);
      data[start + 3] = 1;
    }
  });
  return { data, directions, perCurve, rows: curves.length };
}

/**
 * The point at `share` of the length of a curve, from 0 to 1: a mix of the two
 * samples it lies between. The shader does the same, so what this gets wrong
 * the shader gets wrong too. Written into `target`.
 */
export function pointInSamples(
  { data, perCurve }: CurveSamples,
  row: number,
  share: number,
  target: Vector3,
): Vector3 {
  const place = Math.min(1, Math.max(0, share)) * (perCurve - 1);
  // The last sample has no neighbour after it, so it belongs to the one before.
  const column = Math.min(Math.floor(place), perCurve - 2);
  const mix = place - column;
  const before = (row * perCurve + column) * STRIDE;
  const component = (axis: number) => {
    const from = data[before + axis] ?? 0;
    const to = data[before + STRIDE + axis] ?? 0;
    return from + (to - from) * mix;
  };
  return target.set(component(0), component(1), component(2));
}

/**
 * The points or the directions as a texture. Floats, because the usual pixels hold whole steps
 * from 0 to 255: far too coarse for a place, and never negative.
 */
export function curveTexture(
  pixels: Float32Array<ArrayBuffer>,
  { perCurve, rows }: Pick<CurveSamples, 'perCurve' | 'rows'>,
): DataTexture {
  const texture = new DataTexture(
    pixels,
    perCurve,
    rows,
    RGBAFormat,
    FloatType,
  );
  // Without this it is never sent to the GPU, and reads as black.
  texture.needsUpdate = true;
  return texture;
}
