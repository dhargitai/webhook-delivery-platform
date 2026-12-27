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
} as const;
