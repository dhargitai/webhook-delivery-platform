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

/** The lamp on a roof, which shows the state of the endpoint's circuit. */
export const LAMP = {
  /** Much above 1 the renderer bleaches it, and red turns pink. */
  glow: 1.1,
  /** One blink of a half-open circuit, in ms. */
  blinkMs: 1_000,
  /** What is left of the glow at the dark end of a blink, from 0 to 1. */
  blinkLow: 0.1,
  /**
   * How long a half-open circuit is shown at least, in ms. An open one lasts
   * 4 s or more at normal speed, so the scene has time to catch up.
   */
  testMs: 2_000,
} as const;

/**
 * How fast windows and lamps follow a change, per second: what is left of the
 * difference shrinks to about a third in 1/8 s.
 */
export const LIGHT_FADE = 8;
