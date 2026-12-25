import type { Vector3 } from 'three';
import {
  type CapsuleSource,
  seedOf,
  STATUSES,
  type Status,
} from '../engine/capsule-source.js';
import { type Journey, LoopingLegs } from './looping-legs.js';

export interface CrowdCapsule extends Journey {
  status: Status;
  /** From 0, black, to 1, its full colour. */
  brightness: number;
  offset: Vector3;
}

/** Capsules that go round for ever, for the shader. */
export function crowdSource(capsules: readonly CrowdCapsule[]): CapsuleSource {
  const legs = new LoopingLegs(capsules);
  return {
    legs: legs.data,
    // Every leg of theirs is a whole tube, from its start to its end.
    spans: new Float32Array(capsules.flatMap(() => [0, 1])),
    styles: new Float32Array(
      capsules.flatMap(({ status, brightness }, place) => [
        STATUSES.indexOf(status),
        brightness,
        seedOf(place),
        0,
      ]),
    ),
    offsets: new Float32Array(
      capsules.flatMap(({ offset }) => offset.toArray()),
    ),
    count: capsules.length,
    update: (now) => legs.update(now) > 0,
  };
}
