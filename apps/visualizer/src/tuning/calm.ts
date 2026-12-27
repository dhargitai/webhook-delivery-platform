/**
 * What is different for visitors who ask their system for less motion. The
 * story is the same, and so is what every colour and shape says. Only what
 * moves suddenly, shakes or bounces does so softly or not at all.
 */
export const CALM = {
  /**
   * How fast the story starts, where 1 is normal. Slower as a whole rather than
   * slower capsules: those would fall behind their events.
   */
  speed: 0.5,
  /** A refused capsule leaves at its usual speed, and none of them rattles. */
  capsule: { kick: 1, wobble: 0 },
  /** The hatch closes rather than slams, and stops where it should. */
  hatch: { slam: 0.3, rebound: 0, stiffness: 60, damping: 16 },
  barrier: { swing: 10 },
  /** A dead letter sinks to its place without a hop. */
  pile: { seconds: 0.9, hop: 0 },
} as const;
