import type { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Socket } from './sockets.js';
import { tubeCurve } from './tube-curve.js';
import type { Vector } from './vector.js';

/** Not opposite each other, and at different heights, as in the layout. */
const EXIT: Socket = {
  id: 'exit',
  flow: 'out',
  position: [-1, 0.6, -1.5],
  direction: [0, 0, -1],
};
const HATCH: Socket = {
  id: 'hatch',
  flow: 'in',
  position: [-5, 0.4, -4.5],
  direction: [0, 0, 1],
};

function expectClose(actual: Vector3, expected: Vector) {
  actual.toArray().forEach((value, axis) => {
    expect(value).toBeCloseTo(expected[axis]!, 2);
  });
}

describe('tubeCurve', () => {
  it('starts at the one socket and ends at the other', () => {
    const curve = tubeCurve(EXIT, HATCH, 0.4);

    expectClose(curve.getPoint(0), EXIT.position);
    expectClose(curve.getPoint(1), HATCH.position);
  });

  it('leaves straight out of the one wall and arrives straight into the other', () => {
    const curve = tubeCurve(EXIT, HATCH, 0.4);

    expectClose(curve.getTangent(0), [0, 0, -1]);
    // Into the wall, so against the way the socket points.
    expectClose(curve.getTangent(1), [0, 0, -1]);
  });

  it('leaves upwards from a socket that points up', () => {
    const top: Socket = { ...EXIT, direction: [0, 1, 0] };

    expectClose(tubeCurve(top, HATCH, 0.4).getTangent(0), [0, 1, 0]);
  });

  it('keeps its shape at any size, since a handle is a share of the distance', () => {
    const twiceAsFar = (socket: Socket): Socket => {
      const [x, y, z] = socket.position;
      return { ...socket, position: [2 * x, 2 * y, 2 * z] };
    };

    const small = tubeCurve(EXIT, HATCH, 0.4).getPoint(0.25);
    const large = tubeCurve(twiceAsFar(EXIT), twiceAsFar(HATCH), 0.4).getPoint(
      0.25,
    );

    expectClose(large, [2 * small.x, 2 * small.y, 2 * small.z]);
  });
});
