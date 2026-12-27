import { LineCurve3, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { even } from '../engine/easing.js';
import type { Leg, Pose } from '../engine/leg.js';
import { crowdOf, poseInCrowd } from './crowd.js';

const LEGS: Leg[] = [
  {
    curve: new LineCurve3(new Vector3(0, 0, 0), new Vector3(10, 0, 0)),
    lane: 0,
    duration: 10,
    easing: even,
  },
];

const newPose = (): Pose => ({
  position: new Vector3(),
  direction: new Vector3(),
  scale: 0,
});

describe('crowdOf', () => {
  it('keeps the ones it had when it grows, so that nothing jumps', () => {
    expect(crowdOf(50).slice(0, 20)).toEqual(crowdOf(20));
  });

  it('gives each a place of its own, at most 1 from the middle', () => {
    const offsets = crowdOf(200).map(({ offset }) => offset);

    expect(new Set(offsets.map((o) => o.toArray().join())).size).toBe(200);
    expect(Math.max(...offsets.map((o) => o.length()))).toBeLessThanOrEqual(1);
  });
});

describe('poseInCrowd', () => {
  const member = { ahead: 3, offset: new Vector3(0, 0.5, -0.5), tint: 1 };

  it('stays on the route without spread', () => {
    const pose = newPose();
    poseInCrowd(LEGS, member, 0, 2, pose);
    expect(pose.position.toArray()).toEqual([5, 0, 0]);
  });

  it('keeps the same distance from the route all the way', () => {
    const pose = newPose();
    poseInCrowd(LEGS, member, 2, 2, pose);
    expect(pose.position.toArray()).toEqual([5, 1, -1]);
    poseInCrowd(LEGS, member, 2, 6, pose);
    expect(pose.position.toArray()).toEqual([9, 1, -1]);
  });
});
