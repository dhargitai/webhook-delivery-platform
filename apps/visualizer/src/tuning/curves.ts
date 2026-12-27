export const CURVES = {
  /**
   * How many points of each path the GPU gets. Between two of them a capsule
   * goes straight, so too few cut the corners.
   */
  samples: 64,
} as const;
