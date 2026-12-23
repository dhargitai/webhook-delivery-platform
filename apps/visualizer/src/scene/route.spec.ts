import { LineCurve3, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { even } from '../engine/easing.js';
import type { Leg } from '../engine/leg.js';
import { poseOnRoute } from './route.js';

/** 4 seconds, then a gap in space, then 2 seconds. */
const LEGS: Leg[] = [
  {
    curve: new LineCurve3(new Vector3(0, 0, 0), new Vector3(4, 0, 0)),
    lane: 0,
    duration: 4,
    easing: even,
  },
  {
    curve: new LineCurve3(new Vector3(10, 0, 0), new Vector3(10, 0, 2)),
    lane: 0,
    duration: 2,
    easing: even,
  },
];

function positionAt(legs: readonly Leg[], seconds: number): number[] {
  const pose = { position: new Vector3(), direction: new Vector3(), scale: 0 };
  poseOnRoute(legs, seconds, pose);
  return pose.position.toArray();
}

describe('poseOnRoute', () => {
  it('goes on with the next leg when one is over', () => {
    expect(positionAt(LEGS, 3)).toEqual([3, 0, 0]);
    expect(positionAt(LEGS, 5)).toEqual([10, 0, 1]);
  });

  it('starts over after the last leg', () => {
    expect(positionAt(LEGS, 6)).toEqual([0, 0, 0]);
    expect(positionAt(LEGS, 6 + 5)).toEqual([10, 0, 1]);
  });

  it('refuses a route that takes no time, which has no place to give', () => {
    expect(() => positionAt([], 1)).toThrow(RangeError);
  });
});
