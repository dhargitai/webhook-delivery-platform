import { describe, expect, it } from 'vitest';
import type { World } from '../simulator/world.js';
import type { LayoutItem } from '../tuning/layout.js';
import { hasSmallNames, labelsOf } from './labels.js';

const WORLD: World = {
  tenants: [
    {
      id: 'bakery',
      eventTypes: [],
      meanGapMs: 1,
      endpoints: [
        {
          id: 'bakery-back-office',
          eventTypes: [],
          latency: { median: 1, spread: 0 },
        },
      ],
    },
  ],
};
const LAYOUT: LayoutItem[] = [
  { id: 'base', role: 'base', position: [0, -1, 0], size: [9, 1, 9] },
  { id: 'bakery', role: 'station', position: [2, 0, 5], size: [2, 1, 2] },
  {
    id: 'bakery-back-office',
    role: 'building',
    position: [3, 0, -5],
    size: [1, 2, 1],
  },
];

describe('labelsOf', () => {
  it('names each tenant at its station and each endpoint, with its tenant apart, at its building', () => {
    const labels = labelsOf(LAYOUT, WORLD);

    expect(labels).toEqual([
      // In front of the station, on the floor.
      { id: 'bakery', side: 'sender', name: 'Bakery', at: [2, 0, 6] },
      // On top of the building.
      {
        id: 'bakery-back-office',
        side: 'receiver',
        tenant: 'Bakery',
        name: 'Back office',
        at: [3, 2, -5],
      },
    ]);
  });
});

describe('hasSmallNames', () => {
  it('is for a phone, however it is held', () => {
    expect(hasSmallNames({ width: 390, height: 390 })).toBe(true);
    expect(hasSmallNames({ width: 740, height: 285 })).toBe(true);
    expect(hasSmallNames({ width: 768, height: 507 })).toBe(false);
    expect(hasSmallNames({ width: 1424, height: 569 })).toBe(false);
  });
});
