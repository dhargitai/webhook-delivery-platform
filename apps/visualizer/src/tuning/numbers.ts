/** The numbers of the page. */
export const NUMBERS = {
  /**
   * How much of the story the rates and the latency look back on, in ms. With
   * less they jump about, with more they are slow to show an outage.
   */
  windowMs: 30_000,
} as const;
