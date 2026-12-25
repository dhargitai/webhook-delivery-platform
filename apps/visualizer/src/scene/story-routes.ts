import { cruiseDuration } from '../engine/easing.js';
import type { DrawnMove, Routes } from '../engine/journeys.js';
import type { Rest } from '../engine/leg-shader.js';
import { CAPSULES } from '../tuning/capsules.js';
import { tubeCurve } from './tube-curve.js';
import { TUBE_LIST } from './tube-list.js';

/** How a capsule goes through the tube of each move. */
export const MANNERS: Record<DrawnMove, { rest?: Rest; backwards?: boolean }> =
  {
    inbound: { rest: 'start' },
    // At full size: it may have to wait there for the answer.
    deliver: { rest: 'stop' },
    accept: { rest: 'vanish' },
    bounce: { rest: 'kick', backwards: true },
    // Until step 4.4 lets it circle, it is out of sight while it waits.
    toLoop: { rest: 'end' },
    fromLoop: { rest: 'start' },
    drop: { rest: 'end' },
  };

/** The id of the tube that a move goes through. */
function tubeFor(
  move: DrawnMove,
  { tenantId, endpointId }: Parameters<Routes>[1],
): string {
  switch (move) {
    case 'inbound':
      return `${tenantId}:out>sorter:in:${tenantId}`;
    case 'deliver':
    case 'accept':
    case 'bounce':
      return `sorter:out:${endpointId}>${endpointId}:hatch`;
    case 'toLoop':
      return 'sorter:out:loop>loop:in';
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
}: {
  handle: number;
  /** In world units per second. */
  speed: number;
  /** The share of a trip's time spent speeding up, or slowing down. */
  pull: number;
  /** How many times `speed` a refused capsule leaves the hatch at. */
  kick: number;
}): Routes {
  const lengths = new Map(
    TUBE_LIST.map(({ id, from, to }) => [
      id,
      tubeCurve(from, to, handle).getLength(),
    ]),
  );
  const seconds = (length: number, rest: Rest): number => {
    if (rest === 'vanish') return CAPSULES.appear;
    if (rest === undefined) return cruiseDuration(length, speed, 0);
    return cruiseDuration(length, speed, pull, rest === 'kick' ? kick : 0);
  };
  return (move, delivery) => {
    const tube = tubeFor(move, delivery);
    const length = lengths.get(tube);
    if (length === undefined) return undefined;
    return { tube, durationMs: seconds(length, MANNERS[move].rest) * 1_000 };
  };
}
