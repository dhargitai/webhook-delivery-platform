import { describe, expect, it } from 'vitest';
import { CAPSULES } from './capsules.js';
import { TUBES } from './tubes.js';

describe('CAPSULES', () => {
  it.each([1, 2] as const)(
    'fit side by side in the %i lane(s) of a tube',
    (lanes) => {
      expect(lanes * CAPSULES.size).toBeLessThan(2 * TUBES.radius[lanes]);
    },
  );
});
