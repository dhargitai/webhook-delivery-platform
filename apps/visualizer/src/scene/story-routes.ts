import { cruiseDuration } from '../engine/easing.js';
import type { DrawnMove, Places, Routes } from '../engine/journeys.js';
import type { Rest } from '../engine/leg-shader.js';
import { BARRIER } from '../tuning/barrier.js';
import { CAPSULES } from '../tuning/capsules.js';
import { LAYOUT } from '../tuning/layout.js';
import { curveRows } from './curve-rows.js';

/** What a capsule does at the ends of each move. */
export const MANNERS: Record<DrawnMove, Rest> = {
  inbound: 'start',
  // At full size: it may have to wait there for the answer.
  deliver: 'stop',
  moveUp: 'shift',
  accept: 'vanish',
  bounce: 'kick',
  toBarrier: 'stop',
  turnBack: 'turn',
  // Into the ring, round and out again without stopping.
  toLoop: 'join',
  circle: 'round',
  fromLoop: 'part',
  // At full speed out of the tube: the pile takes over from there.
  drop: undefined,
};

/** The id of the tube that a move goes through, or of the ring. */
function tubeFor(
  move: DrawnMove,
  { tenantId, endpointId }: Parameters<Routes>[1],
): string {
  switch (move) {
    case 'inbound':
      return `${tenantId}:out>sorter:in:${tenantId}`;
    case 'deliver':
    case 'moveUp':
    case 'accept':
    case 'bounce':
    case 'toBarrier':
    case 'turnBack':
      return `sorter:out:${endpointId}>${endpointId}:hatch`;
    case 'toLoop':
      return 'sorter:out:loop>loop:in';
    case 'circle':
      return 'loop';
    case 'fromLoop':
      return 'loop:out>sorter:in:loop';
    case 'drop':
      return 'sorter:out:bin>bin:in';
  }
}

/** The tubes of our layout as the ways of the story, with their times. */
export function storyRoutes({
  handle,
  speed,
  pull,
  kick,
  lineGap,
}: {
  handle: number;
  /** In world units per second. */
  speed: number;
  /** The share of a trip's time spent speeding up, or slowing down. */
  pull: number;
  /** How many times `speed` a refused capsule leaves the hatch at. */
  kick: number;
  /** How far apart capsules wait at a hatch, in world units. */
  lineGap: number;
}): Routes {
  const lengths = new Map(
    curveRows(LAYOUT, handle).map(({ id, curve }) => [id, curve.getLength()]),
  );
  /** Where in a tube a place in the line is, as a share of its length. */
  const placeAt = (place: number, length: number): number => {
    // Those that do not fit share the last place, a gap away from the sorter.
    const last = Math.max(0, Math.floor(length / lineGap) - 1);
    return 1 - (Math.min(place, last) * lineGap) / length;
  };
  /** The part of its tube that a move covers. */
  const spanOf = (move: DrawnMove, places: Places, length: number) => {
    const from = placeAt(places.from, length);
    const to = placeAt(places.to, length);
    // Its nose is half its length ahead of it.
    const ahead = BARRIER.gap + (CAPSULES.size * CAPSULES.length) / 2;
    const stop = BARRIER.at - ahead / length;
    switch (move) {
      case 'deliver':
        return { from: 0, to };
      case 'moveUp':
        return { from, to };
      case 'accept':
        return { from, to: 1 };
      case 'bounce':
        return { from, to: 0 };
      case 'toBarrier':
        return { from: 0, to: stop };
      case 'turnBack':
        return { from: stop, to: 0 };
      default:
        return { from: 0, to: 1 };
    }
  };
  const seconds = (rest: Rest, distance: number, places: Places): number => {
    switch (rest) {
      case 'shift':
        return CAPSULES.moveUp * (places.from - places.to);
      case 'vanish':
        // From further back it has to pass the others first.
        return CAPSULES.appear + distance / speed;
      case 'kick':
        return cruiseDuration(distance, speed, pull, kick);
      case 'start':
      case 'end':
      case 'stop':
      case 'turn':
        return cruiseDuration(distance, speed, pull);
      default:
        return distance / speed;
    }
  };
  return (move, delivery, places) => {
    const tube = tubeFor(move, delivery);
    const length = lengths.get(tube);
    if (length === undefined) return undefined;
    const { from, to } = spanOf(move, places, length);
    const distance = Math.abs(to - from) * length;
    const durationMs = seconds(MANNERS[move], distance, places) * 1_000;
    return { tube, from, to, durationMs };
  };
}
