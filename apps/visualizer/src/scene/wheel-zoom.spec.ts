import { describe, expect, it } from 'vitest';
import { wheelZoom } from './wheel-zoom.js';

const PIXELS = 0;
const LINES = 1;

describe('wheelZoom', () => {
  it('undoes a step towards the scene with the same step back', () => {
    const closer = wheelZoom({ deltaY: -100, deltaMode: PIXELS });
    const back = wheelZoom({ deltaY: 100, deltaMode: PIXELS });

    expect(closer).toBeGreaterThan(1);
    expect(closer * back).toBeCloseTo(1);
  });

  it('follows the small steps of a trackpad finely', () => {
    const factor = wheelZoom({ deltaY: -2, deltaMode: PIXELS });

    expect(factor).toBeGreaterThan(1);
    expect(factor).toBeLessThan(1.05);
  });

  it('takes no leap, however far a wheel says it turned', () => {
    expect(wheelZoom({ deltaY: -5_000, deltaMode: PIXELS })).toBeLessThan(1.5);
  });

  it('counts a wheel that reports lines like one that reports pixels', () => {
    // Firefox reports a notch of a mouse as 3 lines.
    expect(wheelZoom({ deltaY: -3, deltaMode: LINES })).toBeCloseTo(
      wheelZoom({ deltaY: -100, deltaMode: PIXELS }),
    );
  });
});
