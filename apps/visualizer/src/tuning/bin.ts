/** The dead-letter bin and the pile in it. Lengths are in world units. */
export const BIN = {
  /** How thick its walls and its floor are. */
  wall: 0.12,
  /** How high above the rim the tube ends, so that a capsule can be seen to fall. */
  mouth: 0.75,
  /** How high the pile may rise above the rim in the middle. */
  heap: 0.3,
  /** No more than this many are drawn. The bin is full before that. */
  places: 200,
  /** How long a capsule takes from the tube to its place, in s. */
  fall: 0.45,
  /** How high it hops when it lands. */
  hop: 0.14,
  /**
   * Another number gives another pile. With some of them the first capsule lies
   * behind the front walls, where nobody sees it.
   */
  seed: 1,
} as const;
