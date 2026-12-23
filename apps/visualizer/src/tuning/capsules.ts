export const CAPSULES = {
  /** In world units per second. */
  speed: 3,
  /**
   * How wide a capsule is. It fits a tube with one lane, and two of them fit
   * side by side in a tube with two.
   */
  size: 0.22,
  /** Its length, in widths. */
  length: 2,
  /**
   * How far to the right of the middle it keeps in a tube with two lanes, in
   * world units. More than half its width, or two would touch as they pass.
   */
  lane: 0.125,
  /**
   * Its own light, on top of what falls on it. More is brighter, and paler: a
   * strong light loses its colour on the way to the screen.
   */
  glow: 0.25,
} as const;
