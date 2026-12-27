import { describe, expect, it } from 'vitest';
import { CAMERA } from '../tuning/camera.js';
import { cameraPosition } from './camera-position.js';

describe('cameraPosition', () => {
  it('looks along all three axes equally at the default angles', () => {
    const [x, y, z] = cameraPosition(CAMERA);

    expect(x).toBeGreaterThan(0);
    expect(y).toBeCloseTo(x);
    expect(z).toBeCloseTo(x);
  });

  it('turns from the z axis towards the x axis as the azimuth grows', () => {
    const at = (azimuth: number) =>
      cameraPosition({ azimuth, elevation: 0, distance: 10 });

    const [x0, y0, z0] = at(0);
    expect([x0, y0]).toEqual([0, 0]);
    expect(z0).toBeCloseTo(10);
    const [x90, , z90] = at(90);
    expect(x90).toBeCloseTo(10);
    expect(z90).toBeCloseTo(0);
  });

  it('keeps its distance from the origin at any angle', () => {
    const position = cameraPosition({
      azimuth: 200,
      elevation: 70,
      distance: 25,
    });

    expect(Math.hypot(...position)).toBeCloseTo(25);
  });
});
