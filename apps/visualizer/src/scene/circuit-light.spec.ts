import { describe, expect, it } from 'vitest';
import { LAMP } from '../tuning/lights.js';
import { circuitLight } from './circuit-light.js';

/** The lamp's glow over one blink, in 20 steps. */
const glows = (reducedMotion: boolean) =>
  Array.from(
    { length: 20 },
    (_, i) =>
      circuitLight('half_open', (i / 20) * LAMP.blinkMs, reducedMotion).glow,
  );

describe('circuitLight', () => {
  it('lights the windows only while the circuit is closed, and the lamp only while it is not', () => {
    const closed = circuitLight('closed', 0, false);
    const open = circuitLight('open', 0, false);

    expect(closed).toMatchObject({ windows: 1, glow: 0 });
    expect(open.windows).toBe(0);
    expect(open.glow).toBeGreaterThan(0);
  });

  it('blinks while half-open, without going out', () => {
    expect(Math.max(...glows(false))).toBeCloseTo(LAMP.glow);
    expect(Math.min(...glows(false))).toBeLessThan(LAMP.glow / 3);
    expect(Math.min(...glows(false))).toBeGreaterThan(0);
  });

  it('does not blink for a viewer who asked for less motion', () => {
    expect(new Set(glows(true))).toEqual(new Set([LAMP.glow]));
  });

  it('tells open and half-open apart by colour too', () => {
    expect(circuitLight('open', 0, false).color).not.toBe(
      circuitLight('half_open', 0, false).color,
    );
  });
});
