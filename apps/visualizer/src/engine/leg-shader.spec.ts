import { describe, expect, it } from 'vitest';
import { legCode, type Rest } from './leg-shader.js';

describe('legCode', () => {
  it('has a number of its own for every kind of leg', () => {
    const rests: Rest[] = [undefined, 'start', 'end', 'stop', 'vanish', 'kick'];
    const codes = rests.flatMap((rest) =>
      ([1, 2] as const).flatMap((lanes) =>
        [false, true].map((backwards) => legCode({ rest, lanes, backwards })),
      ),
    );

    expect([...codes].sort((a, b) => a - b)).toEqual(
      Array.from({ length: 6 * 2 * 2 }, (_, i) => i),
    );
  });
});
