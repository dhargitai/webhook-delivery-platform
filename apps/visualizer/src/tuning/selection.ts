/** Clicking in the scene. */
export const SELECTION = {
  /**
   * How far the pointer may move between down and up, in px, and it is still a
   * click. With 0 an unsteady hand never hits, and with a lot, moving the view a
   * little chooses the building under the pointer, or pauses the story.
   */
  slack: 6,
  /**
   * The light that a building gives off, where 0 is none and 1 is its own
   * colour once more: under the pointer, and while it is chosen.
   */
  hovered: 0.3,
  chosen: 0.55,
  /**
   * How near to a capsule a click has to be, in px from its middle line, with a
   * mouse and with a finger. On a phone it is about 4 by 8 px. With more, a click
   * that should let the story go on chooses a capsule instead.
   */
  reach: { mouse: 14, touch: 22 },
  /**
   * What is left of the light of the other capsules, 0 to 1. On the screen it
   * looks like more: 0.35 can hardly be told from all of it.
   */
  othersDim: 0.15,
  /**
   * How many times its own light the chosen capsule gives off. With a lot it turns
   * white, and its colour says what it is doing.
   */
  capsuleGlow: 2,
  /**
   * How many times larger it is drawn. An event for two endpoints is two capsules
   * at the very same place until the sorter, and the chosen one has to cover the
   * other. From about 1.36 on it sticks out of the thin tubes.
   */
  capsuleSize: 1.35,
  /** How often the details of the chosen capsule are brought up to date, in ms. */
  refreshMs: 100,
} as const;
