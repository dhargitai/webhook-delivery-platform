import { MAX_ATTEMPTS } from '@wdp/core/retry-policy';

/**
 * The dark bands around a capsule, one for each failed attempt. The shader
 * draws them on the ones that fly, and a texture on the ones in the bin.
 */
export const BANDS = {
  /**
   * Where the first begins and how far they all reach, as shares of the
   * length: away from the round ends, which would hide one from most sides.
   */
  start: 0.16,
  reach: 0.72,
  /** How much of its room a band takes up, and how dark it is. */
  width: 0.6,
  ink: 0.12,
} as const;

/** What is left of the colour at a place from one end, 0, to the other, 1. */
export function inkAt(along: number, failures: number): number {
  const band = ((along - BANDS.start) / BANDS.reach) * MAX_ATTEMPTS;
  const marked = band > 0 && band < failures && band % 1 < BANDS.width;
  return marked ? BANDS.ink : 1;
}
