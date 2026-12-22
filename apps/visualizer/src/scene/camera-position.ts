import type { CameraAngles } from '../tuning/camera.js';

const RADIANS_PER_DEGREE = Math.PI / 180;

/**
 * The point `distance` from the origin in the direction of the two angles
 * (spherical coordinates). Raising the camera shortens its reach over the
 * floor by the cosine of the elevation, and the azimuth splits that reach
 * between x and z.
 */
export function cameraPosition({
  azimuth,
  elevation,
  distance,
}: CameraAngles): [x: number, y: number, z: number] {
  const around = azimuth * RADIANS_PER_DEGREE;
  const up = elevation * RADIANS_PER_DEGREE;
  const reach = distance * Math.cos(up);
  return [
    reach * Math.sin(around),
    distance * Math.sin(up),
    reach * Math.cos(around),
  ];
}
