/** The numbers of the page. */
export const NUMBERS = {
  /**
   * How much of the story the rates and the latency look back on, in ms. With
   * less they jump about, with more they are slow to show an outage.
   */
  windowMs: 30_000,
  /**
   * How often the page shows new ones, in ms. Much faster and nobody can read
   * them, much slower and they seem to have nothing to do with the scene.
   */
  refreshMs: 500,
} as const;
