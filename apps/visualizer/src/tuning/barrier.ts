/** The half barrier in the tube of a building, which shuts with its circuit. */
export const BARRIER = {
  /**
   * Where it stands, as a share of the tube from the sorter on. Nearer to the
   * sorter, that would hide the capsules that turn back here.
   */
  at: 0.62,
  /** How far before it a capsule stops, in world units from its nose. */
  gap: 0.08,
  /** The share of its way back in which a capsule swings to the other lane. */
  turn: 0.5,
  /** How quickly it swings: it covers most of the way in 2 / swing seconds. */
  swing: 22,
  /** The light of its own that it has while it is shut. */
  glow: 0.8,
} as const;
