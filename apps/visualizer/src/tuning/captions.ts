/** The line that explains what just happened. */
export const CAPTIONS = {
  /**
   * How long each one stays at least, in ms of the viewer's time. With less it is
   * gone before it is read, with much more the text falls behind the scene.
   */
  leastMs: 4_000,
  /** How often the page looks for another one, in ms. */
  everyMs: 100,
} as const;
