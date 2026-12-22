import { describe, expect, it } from 'vitest';
import { WORLD } from '../simulator/world.js';
import { LAYOUT, type LayoutItem, type Role } from './layout.js';

const idsOf = (role: Role) =>
  LAYOUT.filter((item) => item.role === role)
    .map((item) => item.id)
    .sort();

/** Where an item begins and ends along x, y and z. */
function spans({ position: [x, y, z], size: [w, h, d] }: LayoutItem) {
  return [
    [x - w / 2, x + w / 2],
    [y, y + h],
    [z - d / 2, z + d / 2],
  ] as const;
}

function overlap(a: LayoutItem, b: LayoutItem): boolean {
  const others = spans(b);
  return spans(a).every(([from, to], axis) => {
    const [otherFrom, otherTo] = others[axis]!;
    return from < otherTo && otherFrom < to;
  });
}

describe('LAYOUT', () => {
  it('has a station for every tenant and a building for every endpoint', () => {
    const { tenants } = WORLD;

    expect(idsOf('station')).toEqual(tenants.map(({ id }) => id).sort());
    expect(idsOf('building')).toEqual(
      tenants.flatMap(({ endpoints }) => endpoints.map(({ id }) => id)).sort(),
    );
  });

  it('puts no two objects in the same place', () => {
    const clashes = LAYOUT.flatMap((a, i) =>
      LAYOUT.slice(i + 1)
        .filter((b) => overlap(a, b))
        .map((b) => `${a.id} and ${b.id}`),
    );

    expect(clashes).toEqual([]);
  });

  it('keeps every object within the edges of the base', () => {
    const base = LAYOUT.find((item) => item.role === 'base');
    if (base === undefined) throw new Error('the layout has no base');
    const [baseX, , baseZ] = spans(base);

    const outside = LAYOUT.filter((item) => {
      const [x, , z] = spans(item);
      return (
        x[0] < baseX[0] || x[1] > baseX[1] || z[0] < baseZ[0] || z[1] > baseZ[1]
      );
    });

    expect(outside.map((item) => item.id)).toEqual([]);
  });
});
