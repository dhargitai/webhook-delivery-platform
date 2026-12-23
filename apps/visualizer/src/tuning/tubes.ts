export const TUBES = {
  /**
   * How far a tube keeps to the direction of its sockets before it turns, as a
   * share of the distance between them. 0 is a straight line. Too high, and the
   * two ends reach past each other, so the tube swings back on itself: from
   * about 0.7 for the tubes that also go far sideways.
   */
  handle: 0.4,
  /** Wide enough for two capsules side by side: one out, one on its way back. */
  radius: 0.275,
  /** How many straight pieces a tube is made of along its length. */
  segments: 48,
  /** How many flat sides go around it. */
  sides: 12,
  /** 0 cannot be seen, and nothing can be seen through 1. */
  opacity: 0.25,
} as const;
