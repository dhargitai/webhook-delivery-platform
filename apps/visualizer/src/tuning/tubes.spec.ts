import { describe, expect, it } from 'vitest';
import { socketsOf } from '../scene/sockets.js';
import { LAYOUT } from './layout.js';
import { BUILDING } from './proportions.js';
import { TUBES } from './tubes.js';

const TUBE_WIDTH = 2 * TUBES.radius;

describe('TUBES', () => {
  it('fit inside the hatch of every building', () => {
    const tooSmall = LAYOUT.filter(({ role, size: [width, height] }) => {
      if (role !== 'building') return false;
      const { hatchWidth, hatchHeight } = BUILDING;
      return (
        width * hatchWidth < TUBE_WIDTH || height * hatchHeight < TUBE_WIDTH
      );
    });

    expect(tooSmall.map(({ id }) => id)).toEqual([]);
  });

  it('leave the sorter side by side without touching', () => {
    const exits = socketsOf(LAYOUT)
      .filter(
        ({ id, direction }) =>
          id.startsWith('sorter:out:') && direction[2] === -1,
      )
      .map(({ position }) => position[0])
      .sort((a, b) => a - b);
    const gaps = exits.slice(1).map((x, i) => x - exits[i]!);

    expect(gaps).toHaveLength(5);
    expect(Math.min(...gaps)).toBeGreaterThan(TUBE_WIDTH);
  });
});
