export const TUBES = {
  /**
   * How far a tube keeps to the direction of its sockets before it turns, as a
   * share of the distance between them. 0 is a straight line. Too high, and the
   * two ends reach past each other, so the tube swings back on itself: from
   * about 0.7 for the tubes that also go far sideways.
   */
  handle: 0.4,
} as const;
