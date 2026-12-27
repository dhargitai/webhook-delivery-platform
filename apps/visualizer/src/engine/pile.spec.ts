import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { cameraAxes } from '../scene/camera-position.js';
import { BIN } from '../tuning/bin.js';
import { CALM } from '../tuning/calm.js';
import { CAMERA } from '../tuning/camera.js';
import { CAPSULES } from '../tuning/capsules.js';
import { LAYOUT } from '../tuning/layout.js';
import { Pile, type RestingPlace, restingPlaces } from './pile.js';

const [w, h] = LAYOUT.find(({ role }) => role === 'bin')!.size;
const SHAPE = {
  inner: w / 2 - BIN.wall,
  floor: BIN.wall,
  rim: h,
  heap: BIN.heap,
  radius: CAPSULES.size / 2,
  length: CAPSULES.size * CAPSULES.length,
};
const PLACES = restingPlaces(SHAPE, { most: BIN.places, seed: BIN.seed });
const HALF = SHAPE.length / 2 - SHAPE.radius;

/** The centres of its two round ends. */
function endsOf({ position, axis }: RestingPlace) {
  return [-HALF, HALF].map((along) =>
    new Vector3(...position).addScaledVector(new Vector3(...axis), along),
  ) as [Vector3, Vector3];
}

/** Points along the middle line of a capsule. */
function lineOf(place: RestingPlace): Vector3[] {
  const [a, b] = endsOf(place);
  return Array.from({ length: 9 }, (_, i) => a.clone().lerp(b, i / 8));
}

const LINES = PLACES.map(lineOf);

function apart(a: readonly Vector3[], b: readonly Vector3[]): number {
  return Math.min(...a.map((p) => Math.min(...b.map((q) => p.distanceTo(q)))));
}

describe('restingPlaces', () => {
  it('puts the first one where it can be seen over the walls', () => {
    // The introduction ends with it: alone in the bin, and not to be missed.
    const [towardsX, up, towardsZ] = cameraAxes(CAMERA).back;
    const [first] = LINES;
    for (const { x, y, z } of first ?? []) {
      // Where the line to the camera gets to the nearer of the two front walls.
      const wall = Math.min(
        (SHAPE.inner - x) / towardsX,
        (SHAPE.inner - z) / towardsZ,
      );
      expect(y + wall * up).toBeGreaterThan(SHAPE.rim);
    }
    expect(first).toHaveLength(9);
  });

  it('fills the bin, and is the same pile every time', () => {
    expect(PLACES.length).toBeGreaterThan(100);
    expect(restingPlaces(SHAPE, { most: 5, seed: BIN.seed })).toEqual(
      PLACES.slice(0, 5),
    );
  });

  it('keeps every capsule inside the walls, on the floor and under the heap', () => {
    for (const { x, y, z } of PLACES.flatMap(endsOf)) {
      const wall = SHAPE.inner - SHAPE.radius + 1e-6;
      expect(Math.max(Math.abs(x), Math.abs(z))).toBeLessThanOrEqual(wall);
      expect(y - SHAPE.radius).toBeGreaterThan(SHAPE.floor - 0.01);
      expect(y + SHAPE.radius).toBeLessThan(SHAPE.rim + SHAPE.heap + 0.01);
    }
  });

  it('lets no two of them be in the same place', () => {
    LINES.forEach((line, i) => {
      for (const other of LINES.slice(i + 1)) {
        // They may press into each other a little, which nobody sees.
        expect(apart(line, other)).toBeGreaterThan(1.6 * SHAPE.radius);
      }
    });
  });

  it('lets none of them float', () => {
    LINES.forEach((line, i) => {
      const lowest = Math.min(...line.map(({ y }) => y)) - SHAPE.radius;
      const nearest = Math.min(
        Infinity,
        ...LINES.slice(0, i).map((other) => apart(line, other)),
      );
      const gap = Math.min(lowest - SHAPE.floor, nearest - 2 * SHAPE.radius);
      expect(gap).toBeLessThan(0.05);
    });
  });
});

describe('Pile', () => {
  const FALL = { mouth: 1.55, seconds: 0.4, hop: 0.1 };
  const pile = () => new Pile(PLACES.slice(0, 3), FALL);

  it('counts a capsule from when it lands in the bin, however many fit', () => {
    const some = pile();
    for (const at of [1, 2, 3, 4, 5]) some.drop(at);

    expect(some.count(0.9)).toBe(0);
    expect(some.count(2)).toBe(2);
    expect(some.count(9)).toBe(5);
    expect(some.shown(9)).toBe(3);
  });

  it('falls from the tube to its place, and stays there', () => {
    const some = pile();
    some.drop(1);
    const [x, y, z] = PLACES[0]!.position;

    const mouth = new Vector3(0, FALL.mouth, 0);
    expect(some.at(0, 1).position.distanceTo(mouth)).toBeCloseTo(0, 6);
    const halfway = some.at(0, 1.1).position.y;
    expect(halfway).toBeLessThan(FALL.mouth);
    expect(halfway).toBeGreaterThan(y);
    const landed = some.at(0, 1.4).position;
    expect(landed.distanceTo(new Vector3(x, y, z))).toBeCloseTo(0, 6);
    expect(some.at(0, 99).position.y).toBe(y);
  });

  it('hops once, and never through its place', () => {
    const some = pile();
    some.drop(0);
    const rest = PLACES[0]!.position[1];
    const heights = Array.from(
      { length: 101 },
      (_, i) => some.at(0, (i / 100) * FALL.seconds).position.y - rest,
    );
    const turns = heights.filter(
      (height, i) =>
        i > 0 &&
        i < 100 &&
        height > heights[i - 1]! &&
        height > heights[i + 1]!,
    );

    expect(Math.min(...heights)).toBeGreaterThanOrEqual(-1e-9);
    expect(turns).toHaveLength(1);
    expect(turns[0]).toBeCloseTo(FALL.hop, 2);
  });

  it('knows when nothing moves, so that nothing has to be drawn anew', () => {
    const some = pile();
    expect(some.isMoving(1)).toBe(false);
    some.drop(2);
    expect(some.isMoving(2.1)).toBe(true);
    expect(some.isMoving(2.5)).toBe(false);
  });

  it('goes on in the last places when it is full', () => {
    const some = pile();
    for (const at of [1, 2, 3, 4]) some.drop(at);

    // The fourth falls again to a place that was taken.
    expect(some.isMoving(4.1)).toBe(true);
    const falling = [0, 1, 2].filter(
      (i) => some.at(i, 4.1).position.y !== PLACES[i]!.position[1],
    );
    expect(falling).toHaveLength(1);
  });

  it('is empty with another story', () => {
    const some = pile();
    some.drop(1);
    some.reset();

    expect(some.count(9)).toBe(0);
    expect(some.shown(9)).toBe(0);
  });

  it('sinks to its place without a hop for those who want less motion', () => {
    const some = pile();
    some.fall = { ...FALL, ...CALM.pile };
    some.drop(0);
    const heights = Array.from(
      { length: 101 },
      (_, i) => some.at(0, (i / 100) * CALM.pile.seconds).position.y,
    );

    expect(heights[50]).toBeGreaterThan(PLACES[0]!.position[1]);
    expect(heights).toEqual([...heights].sort((a, b) => b - a));
  });
});
