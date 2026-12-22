import { describe, expect, it } from 'vitest';
import { LAYOUT, type LayoutItem } from '../tuning/layout.js';
import { type Socket, socketsOf } from './sockets.js';

function find(sockets: readonly Socket[], id: string): Socket {
  const socket = sockets.find((candidate) => candidate.id === id);
  if (socket === undefined) throw new Error(`no socket ${id}`);
  return socket;
}

describe('socketsOf', () => {
  it('gives every station and building a socket, and the sorter one to match', () => {
    const ids = socketsOf(LAYOUT).map((socket) => socket.id);

    for (const { id, role } of LAYOUT) {
      if (role === 'station') {
        expect(ids).toContain(`${id}:out`);
        expect(ids).toContain(`sorter:in:${id}`);
      }
      if (role === 'building') {
        expect(ids).toContain(`${id}:hatch`);
        expect(ids).toContain(`sorter:out:${id}`);
      }
    }
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('moves a socket along with its object', () => {
    const moved = LAYOUT.map((item): LayoutItem => {
      const [x, y, z] = item.position;
      return item.id === 'clinic-calendar'
        ? { ...item, position: [x + 1, y + 2, z - 3] }
        : item;
    });
    const id = 'clinic-calendar:hatch';

    const before = find(socketsOf(LAYOUT), id);
    const after = find(socketsOf(moved), id);

    expect(after.position[0] - before.position[0]).toBeCloseTo(1);
    expect(after.position[1] - before.position[1]).toBeCloseTo(2);
    expect(after.position[2] - before.position[2]).toBeCloseTo(-3);
    expect(after.direction).toEqual(before.direction);
  });

  it('orders the sorter as the objects stand, so that no tubes cross', () => {
    // The layout may list them in any order.
    const sockets = socketsOf([...LAYOUT].reverse());

    for (const [role, side] of [
      ['station', 'in'],
      ['building', 'out'],
    ] as const) {
      const fromLeft = LAYOUT.filter((item) => item.role === role)
        .sort((a, b) => a.position[0] - b.position[0])
        .map(({ id }) => find(sockets, `sorter:${side}:${id}`).position[0]);

      expect(fromLeft).toEqual([...fromLeft].sort((a, b) => a - b));
      expect(new Set(fromLeft).size).toBe(fromLeft.length);
    }
  });

  it('gives every direction a length of 1', () => {
    for (const { direction } of socketsOf(LAYOUT)) {
      expect(Math.hypot(...direction)).toBeCloseTo(1);
    }
  });
});
