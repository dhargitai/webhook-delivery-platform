import { MAX_ATTEMPTS } from '@wdp/core/retry-policy';
import { describe, expect, it } from 'vitest';
import { inkAt } from './bands.js';

/** How many separate dark bands there are from one end to the other. */
function bandsOf(failures: number): number {
  const inks = Array.from({ length: 1_001 }, (_, i) =>
    inkAt(i / 1_000, failures),
  );
  return inks.filter((ink, i) => ink < 1 && (inks[i - 1] ?? 1) === 1).length;
}

describe('inkAt', () => {
  it('draws one band for each failed attempt, up to the last', () => {
    for (let failures = 0; failures <= MAX_ATTEMPTS; failures++) {
      expect(bandsOf(failures)).toBe(failures);
    }
  });

  it('leaves the round ends clear, which are a quarter of the length each', () => {
    expect(inkAt(0.1, MAX_ATTEMPTS)).toBe(1);
    expect(inkAt(0.9, MAX_ATTEMPTS)).toBe(1);
  });
});
