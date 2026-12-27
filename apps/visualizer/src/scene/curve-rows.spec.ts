import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../tuning/layout.js';
import { TUBES } from '../tuning/tubes.js';
import { curveRows } from './curve-rows.js';
import { socketsOf } from './sockets.js';
import { tubesOf } from './tubes.js';

const ROWS = curveRows(LAYOUT, TUBES.handle);

function socket(id: string) {
  const found = socketsOf(LAYOUT).find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`no socket ${id}`);
  return found;
}

function row(id: string) {
  const found = ROWS.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`no row ${id}`);
  return found.curve;
}

describe('curveRows', () => {
  it('has every tube, and the ring of the loop', () => {
    expect(ROWS.map(({ id }) => id)).toEqual([
      ...tubesOf(LAYOUT).map(({ id }) => id),
      'loop',
    ]);
  });

  it('takes the ring from where capsules enter, past where they leave, all the way round', () => {
    const near = (share: number, id: string) => {
      const [x, y, z] = socket(id).position;
      const point = row('loop').getPointAt(share);
      return Math.hypot(point.x - x, point.y - y, point.z - z);
    };

    expect(near(0, 'loop:in')).toBeCloseTo(0, 5);
    expect(near(0.5, 'loop:out')).toBeCloseTo(0, 5);
    expect(near(1, 'loop:in')).toBeCloseTo(0, 5);
  });

  it('goes on in the direction of the tube that leads into it', () => {
    const arriving = row('sorter:out:loop>loop:in').getTangentAt(1);
    const goingOn = row('loop').getTangentAt(0);

    expect(arriving.dot(goingOn)).toBeCloseTo(1, 2);
  });
});
