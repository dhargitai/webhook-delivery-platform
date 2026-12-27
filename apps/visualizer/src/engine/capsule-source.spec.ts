import { describe, expect, it } from 'vitest';
import { seedOf } from './capsule-source.js';

describe('seedOf', () => {
  it('gives every place a number of its own, from 0 up to 1', () => {
    const seeds = Array.from({ length: 1_000 }, (_, place) => seedOf(place));

    expect(new Set(seeds.map((seed) => seed.toFixed(6))).size).toBe(1_000);
    expect(Math.min(...seeds)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...seeds)).toBeLessThan(1);
  });

  it('keeps neighbours apart, or a row of capsules would move as one', () => {
    for (let place = 0; place < 100; place++) {
      const gap = Math.abs(seedOf(place + 1) - seedOf(place));
      // Of a circle: 0.99 and 0.01 are close, too.
      expect(Math.min(gap, 1 - gap)).toBeGreaterThan(0.3);
    }
  });
});
