import { OrthographicCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { LAYOUT, type LayoutItem } from '../tuning/layout.js';
import { cameraPosition } from './camera-position.js';
import { fitView } from './fit-view.js';

const DESKTOP = { width: 1424, height: 569 };
const PHONE = { width: 364, height: 560 };
const MARGIN = 0.05;

/**
 * Where the layout's edges end up on the canvas, as Three.js itself projects
 * them: from -1 (left, bottom) to 1 (right, top).
 */
function edges(
  layout: readonly LayoutItem[],
  canvas: { width: number; height: number },
  angles = { azimuth: 45, elevation: 35, distance: 30 },
) {
  const { zoom, target } = fitView(layout, angles, canvas, MARGIN);
  const { width, height } = canvas;
  const camera = new OrthographicCamera(
    -width / 2,
    width / 2,
    height / 2,
    -height / 2,
    0.1,
    200,
  );
  camera.position.set(...cameraPosition(angles, target));
  camera.lookAt(...target);
  camera.zoom = zoom;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();

  const corners = layout.flatMap(({ position: [x, y, z], size: [w, h, d] }) =>
    [-w / 2, w / 2].flatMap((dx) =>
      [0, h].flatMap((dy) =>
        [-d / 2, d / 2].map((dz) =>
          new Vector3(x + dx, y + dy, z + dz).project(camera),
        ),
      ),
    ),
  );
  const xs = corners.map((corner) => corner.x);
  const ys = corners.map((corner) => corner.y);
  return {
    left: Math.min(...xs),
    right: Math.max(...xs),
    bottom: Math.min(...ys),
    top: Math.max(...ys),
  };
}

describe('fitView', () => {
  // A margin on both sides of a canvas that is 2 wide in these units.
  const limit = 1 - 2 * MARGIN;

  it('fills the height of a wide canvas', () => {
    const { left, right, bottom, top } = edges(LAYOUT, DESKTOP);

    expect(top).toBeCloseTo(limit);
    expect(bottom).toBeCloseTo(-limit);
    expect(right).toBeLessThan(limit);
    expect(left).toBeCloseTo(-right);
  });

  it('fills the width of a phone', () => {
    const { left, right, bottom, top } = edges(LAYOUT, PHONE);

    expect(right).toBeCloseTo(limit);
    expect(left).toBeCloseTo(-limit);
    expect(top).toBeLessThan(limit);
    expect(bottom).toBeCloseTo(-top);
  });

  it('makes room for an object that grows, seen from any side', () => {
    const taller = LAYOUT.map((item): LayoutItem =>
      item.role === 'sorter' ? { ...item, size: [3, 15, 3] } : item,
    );

    const { bottom, top } = edges(taller, DESKTOP, {
      azimuth: 200,
      elevation: 20,
      distance: 40,
    });

    expect(top).toBeCloseTo(limit);
    expect(bottom).toBeCloseTo(-limit);
  });
});
