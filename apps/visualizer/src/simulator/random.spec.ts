import { describe, expect, it } from 'vitest';
import { createRandom, logNormal } from './random.js';

const take = (count: number, next: () => number) =>
  Array.from({ length: count }, next);

describe('createRandom', () => {
  it('gives the same sequence for the same seed, and another for another', () => {
    const first = take(20, createRandom(1));

    expect(take(20, createRandom(1))).toEqual(first);
    expect(take(20, createRandom(2))).not.toEqual(first);
  });

  it('spreads its numbers evenly over 0 to 1, never reaching 1', () => {
    const numbers = take(10_000, createRandom(1));
    const perTenth = Array.from({ length: 10 }, () => 0);
    for (const n of numbers) {
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(1);
      const tenth = Math.floor(n * 10);
      perTenth[tenth] = (perTenth[tenth] ?? 0) + 1;
    }

    expect(Math.min(...perTenth)).toBeGreaterThan(850);
    expect(Math.max(...perTenth)).toBeLessThan(1_150);
  });
});

describe('logNormal', () => {
  it('centres on the median, with a long tail of slow ones', () => {
    const random = createRandom(1);
    const sorted = take(10_000, () =>
      logNormal(random, { median: 100, spread: 0.5 }),
    ).sort((a, b) => a - b);
    const at = (share: number) => sorted[share * 10_000] ?? Number.NaN;

    expect(at(0.5)).toBeGreaterThan(95);
    expect(at(0.5)).toBeLessThan(105);
    // The slowest 1% lie much further above the median than the fastest 1%
    // lie below it: a symmetric spread would fail this.
    expect(at(0.99) - at(0.5)).toBeGreaterThan(2 * (at(0.5) - at(0.01)));
    expect(at(0)).toBeGreaterThan(0);
  });
});
