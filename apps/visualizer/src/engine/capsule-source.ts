/** What a capsule can say with its colour, in the order the shader knows. */
export const STATUSES = ['capsule', 'capsuleRefused'] as const;
/** One of the colours in the palette. */
export type Status = (typeof STATUSES)[number];

/** Numbers per capsule in `styles`: status, brightness, and two that are free. */
export const STYLE_STRIDE = 4;
/** Numbers per capsule in `offsets`: x, y and z. */
export const OFFSET_STRIDE = 3;

/**
 * Something that has capsules to draw: lists with a place for each one, which
 * the GPU reads. Their length is fixed, so nothing is made while it runs.
 */
export interface CapsuleSource {
  /** `LEG_STRIDE` numbers per place: start and duration in s, row, code. */
  readonly legs: Float32Array<ArrayBuffer>;
  /** Does not change once it is drawn. */
  readonly styles: Float32Array<ArrayBuffer>;
  /** Where a capsule is from its route when `spread` is 1. For a crowd. */
  readonly offsets: Float32Array<ArrayBuffer>;
  /** Only the places below this one are drawn. */
  readonly count: number;
  /** Brings the legs up to `now`, in s. Tells whether any changed. */
  update(now: number): boolean;
}
