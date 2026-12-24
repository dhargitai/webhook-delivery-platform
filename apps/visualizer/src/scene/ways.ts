import {
  cruiseDuration,
  type Easing,
  even,
  reversed,
  suction,
} from '../engine/easing.js';
import type { Leg } from '../engine/leg.js';
import type { Rest } from '../engine/leg-shader.js';
import { WORLD } from '../simulator/world.js';
import { CAPSULES } from '../tuning/capsules.js';
import { tubeCurve } from './tube-curve.js';
import { TUBE_LIST } from './tube-list.js';
import type { Tube } from './tubes.js';

/** A tube to go through, and how. */
export interface Way {
  tube: Tube;
  backwards?: boolean;
  rest?: Rest;
}

function tubeOf(id: string): Tube {
  const tube = TUBE_LIST.find((candidate) => candidate.id === id);
  if (tube === undefined) throw new Error(`no tube ${id}`);
  return tube;
}

const KITCHEN = tubeOf('sorter:out:bakery-kitchen>bakery-kitchen:hatch');

// The ways of the first two capsules, until the events decide.
/** Delivered: from a station to a building. */
export const THERE: readonly Way[] = [
  { tube: tubeOf('bakery:out>sorter:in:bakery'), rest: 'start' },
  { tube: KITCHEN, rest: 'end' },
];
/** Refused: back through the same tube, and on to the loop. */
export const BACK: readonly Way[] = [
  { tube: KITCHEN, backwards: true, rest: 'start' },
  { tube: tubeOf('sorter:out:loop>loop:in') },
];

/** Pulled away from where it rests, and slowing down towards it. */
function easingFor(rest: Rest, amount: number): Easing {
  if (rest === undefined) return even;
  return rest === 'start' ? suction(amount) : reversed(suction(amount));
}

export interface WaySettings {
  handle: number;
  lane: number;
  speed: number;
  pull: number;
}

/** The same ways with everything that a pose follows from. */
export function legsOf(
  way: readonly Way[],
  { handle, lane, speed, pull }: WaySettings,
): Leg[] {
  return way.map(({ tube: { from, to, lanes }, backwards, rest }) => {
    const curve = tubeCurve(from, to, handle);
    return {
      curve,
      backwards,
      lane: lanes === 2 ? lane : 0,
      duration: cruiseDuration(
        curve.getLength(),
        speed,
        rest === undefined ? 0 : pull,
      ),
      easing: easingFor(rest, pull),
      appear: rest === 'start' ? CAPSULES.appear : 0,
      disappear: rest === 'end' ? CAPSULES.appear : 0,
    };
  });
}

/** From every station to each of its buildings, for a crowd to spread over. */
export const CROWD_WAYS: readonly (readonly Way[])[] = WORLD.tenants.flatMap(
  ({ id, endpoints }) =>
    endpoints.map((endpoint): Way[] => [
      { tube: tubeOf(`${id}:out>sorter:in:${id}`), rest: 'start' },
      {
        tube: tubeOf(`sorter:out:${endpoint.id}>${endpoint.id}:hatch`),
        rest: 'end',
      },
    ]),
);
