/** How the hatch of a building moves. Openness goes from 0, shut, to 1. */
export const HATCH = {
  /** How far open it stands while nothing happens. */
  ajar: 0.45,
  /** How long it takes to fall shut on a refused capsule, in s. */
  slam: 0.06,
  /** How long it stays shut then, in s. */
  shut: 0.35,
  /** How long it stays open for an accepted one, in s. */
  gulp: 0.16,
  /** How hard the spring pulls it to where it should be. */
  stiffness: 320,
  /** How quickly the spring's wobble dies out. */
  damping: 16,
  /** The share of its speed that it keeps when it bounces off the sill. */
  rebound: 0.3,
} as const;
