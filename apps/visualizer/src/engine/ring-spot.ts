/** How many capsules fit next to each other in the ring: one, and six around. */
export const RING_SPOTS = 7;

/** Where a capsule is across a tube, in world units from its middle. */
export interface Spot {
  right: number;
  above: number;
}

/**
 * The spot across the ring that belongs to a seed from 0 to 1. The first is in
 * the middle, and the others are `distance` from it. Six that far out are also
 * that far from each other, because six triangles with equal sides make a
 * hexagon.
 */
export function ringSpot(seed: number, distance: number): Spot {
  const spot = Math.floor(seed * RING_SPOTS);
  if (spot === 0) return { right: 0, above: 0 };
  const angle = (spot * Math.PI) / 3;
  return {
    right: Math.cos(angle) * distance,
    above: Math.sin(angle) * distance,
  };
}
