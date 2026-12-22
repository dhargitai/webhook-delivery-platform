import type { CameraAngles } from './camera.js';

/**
 * How strong and from where. The colours are in `palette.ts`.
 *
 * Three.js divides reflected light by pi, so at an intensity of about 3.14 a
 * white surface that faces the light comes out white.
 */

/** The soft light: from everywhere, so no side is ever black. */
export const SKY = { intensity: 1.6 } as const;

/**
 * The directional light. Its angles work like the camera's. Low and near the z
 * axis, it lights the walls with the hatches more than the ones beside them.
 */
export const MOON = {
  intensity: 2.6,
  azimuth: 20,
  elevation: 50,
} as const satisfies Pick<CameraAngles, 'azimuth' | 'elevation'> & {
  intensity: number;
};

/** Above 1 a window is brighter than its colour, and drifts towards white. */
export const WINDOWS = { glow: 1.4 } as const;
