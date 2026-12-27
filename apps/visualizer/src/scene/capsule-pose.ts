import { seedOf } from '../engine/capsule-source.js';
import {
  type Easing,
  even,
  gentle,
  launched,
  reversed,
  suction,
} from '../engine/easing.js';
import type { CapsuleLeg } from '../engine/journeys.js';
import { type Pose, poseOnLeg } from '../engine/leg.js';
import type { Rest } from '../engine/leg-shader.js';
import { ringSpot } from '../engine/ring-spot.js';
import { BARRIER } from '../tuning/barrier.js';
import { CAPSULES } from '../tuning/capsules.js';
import { LAYOUT } from '../tuning/layout.js';
import { curveRows } from './curve-rows.js';
import { MANNERS } from './story-routes.js';
import { TUBE_LIST } from './tube-list.js';

/** Writes into `pose` where the capsule in a place is, at a time in s. */
export type CapsulePoser = (
  leg: CapsuleLeg,
  slot: number,
  seconds: number,
  pose: Pose,
) => void;

const LANES = new Map(TUBE_LIST.map(({ id, lanes }) => [id, lanes]));

/**
 * Where a capsule of the story is, worked out as the shader does it. The GPU
 * never tells where it drew something, so whoever needs to know has to do the
 * same sums again. The meaning of each `Rest` is in `leg-shader.ts`: change it
 * there, and change it here.
 */
export function capsulePoser({
  handle,
  pull,
  kick,
  lane,
  spot,
  merge,
}: {
  handle: number;
  pull: number;
  kick: number;
  lane: number;
  spot: number;
  merge: number;
}): CapsulePoser {
  const curves = new Map(
    curveRows(LAYOUT, handle).map(({ id, curve }) => [id, curve]),
  );
  const easingOf = (rest: Rest): Easing => {
    switch (rest) {
      case 'start':
      case 'turn':
        return suction(pull);
      case 'end':
      case 'stop':
        return reversed(suction(pull));
      case 'kick':
        return launched(pull, kick);
      case 'shift':
        return gentle;
      default:
        return even;
    }
  };
  return (leg, slot, seconds, pose) => {
    const curve = curves.get(leg.tube);
    if (curve === undefined) return;
    const rest = MANNERS[leg.kind];
    const duration = leg.durationMs / 1_000;
    const hasSpot = rest === 'join' || rest === 'round' || rest === 'part';
    poseOnLeg(
      {
        curve,
        from: leg.from,
        to: leg.to,
        lane: LANES.get(leg.tube) === 2 ? lane : 0,
        turn: rest === 'turn' ? BARRIER.turn : undefined,
        spot: hasSpot ? ringSpot(seedOf(slot), spot) : undefined,
        merge:
          rest === 'join'
            ? { at: 'end', share: merge }
            : rest === 'part'
              ? { at: 'start', share: merge }
              : undefined,
        duration,
        easing: easingOf(rest),
        appear: rest === 'start' ? CAPSULES.appear : undefined,
        disappear:
          rest === 'end'
            ? CAPSULES.appear
            : rest === 'vanish'
              ? duration
              : undefined,
      },
      seconds - leg.startMs / 1_000,
      pose,
    );
  };
}
