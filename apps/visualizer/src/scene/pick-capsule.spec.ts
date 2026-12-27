import {
  BoxGeometry,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  Vector3,
} from 'three';
import { describe, expect, it } from 'vitest';
import { pickCapsule } from './pick-capsule.js';

const CANVAS = { width: 200, height: 100 };

/** Looks along -z, with the origin in the middle and `zoom` pixels per unit. */
function cameraAt(zoom: number): OrthographicCamera {
  const camera = new OrthographicCamera(-100, 100, 50, -50, 0.1, 100);
  camera.position.set(0, 0, 20);
  camera.zoom = zoom;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return camera;
}

/** Lies along x: 0.4 long and 0.2 wide. */
const capsule = (key: string, x: number, y = 0, scale = 1) => ({
  key,
  pose: {
    position: new Vector3(x, y, 0),
    direction: new Vector3(1, 0, 0),
    scale,
  },
});

const pick = (
  capsules: ReturnType<typeof capsule>[],
  pointer: { x: number; y: number },
  { zoom = 20, solids = [] as Mesh[] } = {},
) =>
  pickCapsule({
    capsules,
    pointer,
    reach: 14,
    size: 0.2,
    length: 0.4,
    camera: cameraAt(zoom),
    canvas: CANVAS,
    solids,
  });

describe('pickCapsule', () => {
  it('takes the nearest one on the screen', () => {
    // At 100 and at 120 px from the left, half way down.
    const two = [capsule('a', 0), capsule('b', 1)];

    expect(pick(two, { x: 107, y: 52 })).toBe('a');
    expect(pick(two, { x: 113, y: 52 })).toBe('b');
  });

  it('takes none when the click is too far away', () => {
    expect(pick([capsule('a', 0)], { x: 100, y: 63 })).toBe('a');
    expect(pick([capsule('a', 0)], { x: 100, y: 65 })).toBeNull();
    expect(pick([], { x: 100, y: 50 })).toBeNull();
  });

  it('can be hit all over when it is large', () => {
    // 80 px long and 40 px wide.
    const zoomedIn = { zoom: 200 };

    expect(pick([capsule('a', 0)], { x: 138, y: 50 }, zoomedIn)).toBe('a');
    expect(pick([capsule('a', 0)], { x: 100, y: 68 }, zoomedIn)).toBe('a');
    expect(pick([capsule('a', 0)], { x: 100, y: 75 }, zoomedIn)).toBeNull();
  });

  it('leaves out one that cannot be seen', () => {
    const wall = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial());
    wall.position.set(0, 0, 5);
    wall.updateMatrixWorld();
    const hidden = capsule('hidden', 0);
    const beside = capsule('beside', 0.8);
    const at = { x: 104, y: 50 };

    expect(pick([hidden, beside], at)).toBe('hidden');
    expect(pick([hidden, beside], at, { solids: [wall] })).toBe('beside');
    // Behind the capsule, the same wall hides nothing.
    wall.position.set(0, 0, -5);
    wall.updateMatrixWorld();
    expect(pick([hidden, beside], at, { solids: [wall] })).toBe('hidden');
    // Shrunk to nothing, on its way into a hatch.
    expect(pick([capsule('a', 0, 0, 0)], at)).toBeNull();
  });
});
