import { describe, expect, it } from 'vitest';
import { legCode, type Rest } from './leg-shader.js';

describe('legCode', () => {
  it('has a number of its own for every kind of leg', () => {
    const rests: Rest[] = [undefined, 'start', 'end'];
    const codes = rests.flatMap((rest) =>
      ([1, 2] as const).flatMap((lanes) =>
        [false, true].map((backwards) => legCode({ rest, lanes, backwards })),
      ),
    );

    expect([...codes].sort((a, b) => a - b)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
    ]);
  });
});
