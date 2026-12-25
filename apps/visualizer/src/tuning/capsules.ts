export const CAPSULES = {
  /** In world units per second, once it is done speeding up. */
  speed: 6,
  /**
   * The share of a trip's time that it takes to get from rest to full speed,
   * and at a hatch from full speed to rest. 0 is at once.
   */
  suction: 0.35,
  /**
   * How many times its cruising speed a refused capsule leaves the hatch at. It
   * loses the rest within the share of the time above. 1 is no kick at all, and
   * below that it creeps away.
   */
  kick: 3,
  /**
   * How far apart the middles of two capsules are that wait at the same hatch,
   * in world units. Less than a capsule's length, and they overlap.
   */
  lineGap: 0.6,
  /** How long it takes to move up by one place in that line, in s. */
  moveUp: 0.25,
  /** How long it takes to grow at a station and to shrink at a hatch, in s. */
  appear: 0.15,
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
   * How far from the middle of the loop's ring six of its seven spots are, in
   * world units. More than a capsule's width, or neighbours would touch.
   */
  spot: 0.235,
  /**
   * Over which share of the tube to the ring a capsule moves to its spot, and
   * back in the tube from it. The tube is thinner than the ring, and from about
   * 0.3 a capsule sticks out of it.
   */
  merge: 0.25,
  /**
   * Its own light, on top of what falls on it. More is brighter, and paler: a
   * strong light loses its colour on the way to the screen.
   */
  glow: 0.25,
  /** How many times brighter the one is that tests a building. */
  testGlow: 3,
  /**
   * How far it tilts as it rattles through a tube, in degrees. The shape is
   * long, so a few are enough: from about 6 its ends leave a tube with two lanes.
   */
  wobble: 4,
  /** How fast it rattles, in radians per second: 6.3 is once a second. */
  wobbleSpeed: 14,
  /**
   * The most deliveries that are drawn at once. The simulator has about 200 with
   * every building broken.
   */
  places: 1_000,
} as const;
