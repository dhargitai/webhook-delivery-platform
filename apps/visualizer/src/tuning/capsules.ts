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
} as const;
