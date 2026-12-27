import { describe, expect, it } from 'vitest';
import { cameraAxes } from '../scene/camera-position.js';
import { dot, type Vector } from '../scene/vector.js';
import { MOON } from './lights.js';

/** The only sides of a box that the camera sees. */
const VISIBLE_SIDES: readonly Vector[] = [
  [0, 1, 0],
  [0, 0, 1],
  [1, 0, 0],
];

describe('MOON', () => {
  it('lights the top most, then the hatch side, then the right side, in clear steps', () => {
    const towardsMoon = cameraAxes(MOON).back;
    const [top = 0, front = 0, right = 0] = VISIBLE_SIDES.map((side) =>
      dot(side, towardsMoon),
    );

    // Two sides of nearly one brightness would hide the edge between them.
    expect(right).toBeGreaterThan(0);
    expect(front - right).toBeGreaterThan(0.1);
    expect(top - front).toBeGreaterThan(0.1);
  });
});
