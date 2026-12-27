import { describe, expect, it } from 'vitest';
import { LAYOUT, type LayoutItem } from '../tuning/layout.js';
import { socketsOf } from './sockets.js';
import { tubesOf } from './tubes.js';

describe('tubesOf', () => {
  it('connects every socket exactly once, so nothing is left without its tube', () => {
    const ends = tubesOf(LAYOUT).flatMap(({ from, to }) => [from.id, to.id]);

    expect(ends.sort()).toEqual(
      socketsOf(LAYOUT)
        .map(({ id }) => id)
        .sort(),
    );
  });

  it('runs from where capsules come out to where they go in', () => {
    for (const { from, to } of tubesOf(LAYOUT)) {
      expect([from.flow, to.flow]).toEqual(['out', 'in']);
    }
  });

  it('joins each station and building to its own place at the sorter', () => {
    const ids = tubesOf(LAYOUT).map(({ id }) => id);

    for (const { id, role } of LAYOUT) {
      if (role === 'station')
        expect(ids).toContain(`${id}:out>sorter:in:${id}`);
      if (role === 'building') {
        expect(ids).toContain(`sorter:out:${id}>${id}:hatch`);
      }
    }
  });

  it('moves the end of a tube along with its building', () => {
    const moved = LAYOUT.map((item): LayoutItem => {
      const [x, y, z] = item.position;
      return item.id === 'clinic-reminders'
        ? { ...item, position: [x + 1, y, z - 2] }
        : item;
    });
    const endAt = (layout: readonly LayoutItem[]) => {
      const tube = tubesOf(layout).find(
        ({ to }) => to.id === 'clinic-reminders:hatch',
      );
      if (tube === undefined) throw new Error('no tube to clinic-reminders');
      return tube.to.position;
    };

    const [x, y, z] = endAt(LAYOUT);
    const after = endAt(moved);

    expect(after[0]).toBeCloseTo(x + 1);
    expect(after[1]).toBeCloseTo(y);
    expect(after[2]).toBeCloseTo(z - 2);
  });

  it('has a second lane only where a refused capsule comes back', () => {
    const twoLanes = tubesOf(LAYOUT).filter(({ lanes }) => lanes === 2);

    expect(twoLanes.map(({ to }) => to.id).sort()).toEqual(
      LAYOUT.filter(({ role }) => role === 'building')
        .map(({ id }) => `${id}:hatch`)
        .sort(),
    );
  });
});
