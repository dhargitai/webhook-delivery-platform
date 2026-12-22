import type { CameraAngles } from '../tuning/camera.js';
import { add, scale, type Vector } from './vector.js';

const RADIANS_PER_DEGREE = Math.PI / 180;

/** The camera's own directions in the scene, each 1 long. */
export interface CameraAxes {
  /** From what it looks at towards the camera. */
  back: Vector;
  /** What is to the right on the screen. */
  right: Vector;
  /** What is up on the screen. */
  up: Vector;
}

/**
 * Turns the two angles into directions (spherical coordinates). Raising the
 * camera shortens its reach over the floor by the cosine of the elevation, and
 * the azimuth splits that reach between x and z. The other two directions are
 * at right angles to it: one level with the floor, one leaning back from it.
 */
export function cameraAxes({
  azimuth,
  elevation,
}: Pick<CameraAngles, 'azimuth' | 'elevation'>): CameraAxes {
  const around = azimuth * RADIANS_PER_DEGREE;
  const above = elevation * RADIANS_PER_DEGREE;
  const [sinAround, cosAround] = [Math.sin(around), Math.cos(around)];
  const [sinAbove, cosAbove] = [Math.sin(above), Math.cos(above)];
  return {
    back: [cosAbove * sinAround, sinAbove, cosAbove * cosAround],
    right: [cosAround, 0, -sinAround],
    up: [-sinAbove * sinAround, cosAbove, -sinAbove * cosAround],
  };
}

/** Where the camera stands to look at `target` from these angles. */
export function cameraPosition(
  angles: CameraAngles,
  target: Vector = [0, 0, 0],
): Vector {
  return add(target, scale(cameraAxes(angles).back, angles.distance));
}
