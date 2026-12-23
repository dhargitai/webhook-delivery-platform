export const TUBES = {
  /**
   * How far a tube keeps to the direction of its sockets before it turns, as a
   * share of the distance between them. 0 is a straight line. Too high, and the
   * two ends reach past each other, so the tube swings back on itself: from
   * about 0.7 for the tubes that also go far sideways.
   */
  handle: 0.4,
  /**
   * By the number of lanes. One lane is as thick as the ring of the loop, which
   * these tubes join. Two are wide enough for capsules to pass each other, and
   * narrow enough for neighbouring tubes not to touch.
   */
  radius: { 1: 0.15, 2: 0.25 },
  /** How many straight pieces a tube is made of along its length. */
  segments: 48,
  /** How many flat sides go around it. */
  sides: 12,
  /** 0 cannot be seen, and nothing can be seen through 1. */
  opacity: 0.25,
} as const;
