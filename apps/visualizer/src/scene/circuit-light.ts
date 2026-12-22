import type { CircuitState } from '../contract/viz-event.js';
import { LAMP } from '../tuning/lights.js';
import { PALETTE } from '../tuning/palette.js';

export interface CircuitLight {
  /** The share of their usual light that the windows give: 0 is dark. */
  windows: number;
  /** How strong the lamp is: 0 is off. */
  glow: number;
  /** Of the lamp. Missing when it is off, so that it fades in its last one. */
  color?: string;
}

/** How a building shows its circuit, `now` ms into the viewer's clock. */
export function circuitLight(
  state: CircuitState,
  now: number,
  reducedMotion: boolean,
): CircuitLight {
  switch (state) {
    case 'closed':
      return { windows: 1, glow: 0 };
    case 'open':
      return { windows: 0, glow: LAMP.glow, color: PALETTE.circuitOpen };
    case 'half_open': {
      // A cosine swings from 1 to -1 and back in one turn: here 1 to 0.
      const turn = (now / LAMP.blinkMs) * 2 * Math.PI;
      const wave = reducedMotion ? 1 : (Math.cos(turn) + 1) / 2;
      const share = LAMP.blinkLow + (1 - LAMP.blinkLow) * wave;
      return {
        windows: 0,
        glow: LAMP.glow * share,
        color: PALETTE.circuitHalfOpen,
      };
    }
  }
}
