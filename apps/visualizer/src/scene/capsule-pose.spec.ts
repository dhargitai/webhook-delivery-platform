import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { CapsuleLeg, DrawnMove } from '../engine/journeys.js';
import type { Pose } from '../engine/leg.js';
import { BARRIER } from '../tuning/barrier.js';
import { CAPSULES } from '../tuning/capsules.js';
import { LAYOUT } from '../tuning/layout.js';
import { TUBES } from '../tuning/tubes.js';
import { capsulePoser } from './capsule-pose.js';
import { curveRows } from './curve-rows.js';
import { storyRoutes } from './story-routes.js';

const SETTINGS = {
  handle: TUBES.handle,
  pull: CAPSULES.suction,
  kick: CAPSULES.kick,
  lane: CAPSULES.lane,
  spot: CAPSULES.spot,
  merge: CAPSULES.merge,
};
const poser = capsulePoser(SETTINGS);
const routes = storyRoutes({
  ...SETTINGS,
  speed: CAPSULES.speed,
  lineGap: CAPSULES.lineGap,
});
const KITCHEN = { tenantId: 'bakery', endpointId: 'bakery-kitchen' };
const CURVES = new Map(
  curveRows(LAYOUT, TUBES.handle).map(({ id, curve }) => [id, curve]),
);

/** A move that starts at 2 s, and its pose at a share of its time. */
function at(kind: DrawnMove, share: number, slot = 1) {
  const trip = routes(kind, KITCHEN, { from: 0, to: 0 });
  if (trip === undefined) throw new Error(`no way for ${kind}`);
  const leg: CapsuleLeg = {
    ...trip,
    kind,
    startMs: 2_000,
    look: { status: 'capsule', failures: 0 },
    endpointId: KITCHEN.endpointId,
  };
  const pose: Pose = {
    position: new Vector3(),
    direction: new Vector3(),
    scale: 0,
  };
  poser(leg, slot, 2 + (share * trip.durationMs) / 1_000, pose);
  const middle = CURVES.get(trip.tube)?.getPointAt(
    (trip.from + (trip.to - trip.from) * share) % 1 || trip.to,
  );
  return { pose, off: middle?.distanceTo(pose.position) ?? NaN };
}

describe('capsulePoser', () => {
  it('keeps to the lane of a tube with two, and to the middle of one with one', () => {
    expect(at('deliver', 1).off).toBeCloseTo(CAPSULES.lane);
    expect(at('drop', 0.5).off).toBeCloseTo(0);
  });

  it('has a spot of its own in the ring, by its place in the lists', () => {
    // Place 0 has the spot in the middle.
    expect(at('circle', 0.25, 0).off).toBeCloseTo(0);
    expect(at('circle', 0.25, 1).off).toBeCloseTo(CAPSULES.spot);
  });

  it('grows at a station and shrinks into a hatch', () => {
    expect(at('inbound', 0).pose.scale).toBe(0);
    expect(at('inbound', 0.5).pose.scale).toBe(1);
    expect(at('accept', 0.5).pose.scale).toBeCloseTo(0.5);
  });

  it('leaves a hatch with a kick, and comes to it slowly', () => {
    const way = (kind: DrawnMove, from: number, to: number) => {
      const { x, y, z } = at(kind, from).pose.position;
      return new Vector3(x, y, z).distanceTo(at(kind, to).pose.position);
    };
    expect(way('bounce', 0, 0.1)).toBeGreaterThan(way('bounce', 0.8, 0.9));
    expect(way('deliver', 0.9, 1)).toBeLessThan(way('deliver', 0.3, 0.4) / 2);
  });

  it('turns back from the barrier over into the other lane, facing the same way', () => {
    const arrived = at('toBarrier', 1).pose;
    const turning = at('turnBack', 0).pose;
    expect(turning.position.distanceTo(arrived.position)).toBeCloseTo(0);
    expect(turning.direction.dot(arrived.direction)).toBeCloseTo(1);
    expect(BARRIER.turn).toBeLessThan(1);
  });
});
