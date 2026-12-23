/**
 * Where parts sit on their object, as shares of its size. Only the ones that
 * both a shape and its sockets need, so that a tube always meets its part.
 */

export const STATION = {
  counterHeight: 0.55,
  tubeRadius: 0.28,
} as const;

export const SORTER = {
  bodyHeight: 0.5,
} as const;

export const BUILDING = {
  /** Narrower than the roof, which leaves room for what sticks out in front. */
  bodyWidth: 0.84,
  /** How far the hatch and the windows stick out of the wall. */
  relief: 0.05,
  hatchWidth: 0.46,
  hatchBottom: 0.06,
  hatchHeight: 0.34,
} as const;
