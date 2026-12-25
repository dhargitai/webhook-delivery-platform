import { describe, expect, it } from 'vitest';
import { legCode, type Rest } from './leg-shader.js';

describe('legCode', () => {
  it('has a number of its own for every kind of leg', () => {
    const rests: Rest[] = [
      undefined,
      'start',
      'end',
      'stop',
      'vanish',
      'kick',
      'shift',
      'join',
      'round',
      'part',
    ];
    const codes = rests.flatMap((rest) =>
      ([1, 2] as const).map((lanes) => legCode({ rest, lanes })),
    );

    expect([...codes].sort((a, b) => a - b)).toEqual(
      Array.from({ length: 10 * 2 }, (_, i) => i),
    );
  });
});
