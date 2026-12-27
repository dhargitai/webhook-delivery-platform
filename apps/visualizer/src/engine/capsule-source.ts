/** What a capsule can say with its colour, in the order the shader knows. */
export const STATUSES = [
  'capsule',
  'capsuleRefused',
  'capsuleWaiting',
  'capsuleParked',
  'capsuleTest',
  'capsuleAccepted',
  'capsuleDead',
] as const;
/** One of the colours in the palette. */
export type Status = (typeof STATUSES)[number];

/** Numbers per capsule in `styles`: status, brightness, seed and failures. */
export const STYLE_STRIDE = 4;
/** Numbers per capsule in `spans`: from and to. */
export const SPAN_STRIDE = 2;
/** Numbers per capsule in `offsets`: x, y and z. */
export const OFFSET_STRIDE = 3;

/**
 * A number from 0 to 1 for a place in the lists, for what should differ from
 * one capsule to the next without a meaning. Steps of the golden ratio spread
 * evenly and never repeat, and neighbours are far apart.
 */
export function seedOf(place: number): number {
  return (place * GOLDEN_RATIO) % 1;
}

const GOLDEN_RATIO = (1 + Math.sqrt(5)) / 2;

/**
 * Something that has capsules to draw: lists with a place for each one, which
 * the GPU reads. Their length is fixed, so nothing is made while it runs.
 */
export interface CapsuleSource {
  /** `LEG_STRIDE` numbers per place: start and duration in s, row, code. */
  readonly legs: Float32Array<ArrayBuffer>;
  /** `SPAN_STRIDE` numbers per place: which part of its tube the leg covers. */
  readonly spans: Float32Array<ArrayBuffer>;
  /** `STYLE_STRIDE` numbers per place: how the capsule looks. */
  readonly styles: Float32Array<ArrayBuffer>;
  /** Where a capsule is from its route when `spread` is 1. For a crowd. */
  readonly offsets: Float32Array<ArrayBuffer>;
  /** Only the places below this one are drawn. */
  readonly count: number;
  /** The place of the one that stands out, while the others go dim. */
  readonly chosenSlot?: number;
  /** Brings the first three lists up to `now`, in s. Tells whether any changed. */
  update(now: number): boolean;
}
