/**
 * From the share of a trip's time to the share of its distance, both from 0 to
 * 1. It changes when a capsule is where, never the path itself.
 */
export type Easing = (share: number) => number;

/** The same speed all the way. */
export const even: Easing = (share) => share;

/**
 * From rest, pulled by a force that stays the same, and then on at an even
 * speed. `amount` is the share of the time spent speeding up: 0 is at full
 * speed at once, 1 never stops speeding up.
 *
 * Under an even pull, distance grows with the square of the time, which is a
 * parabola. It goes on as the straight line that touches it there, so the
 * speed does not jump. Both are divided by `2 - amount`, so they end at 1.
 */
export function suction(amount: number): Easing {
  assertShare(amount);
  if (amount === 0) return even;
  return (share) =>
    share < amount
      ? (share * share) / (amount * (2 - amount))
      : (2 * share - amount) / (2 - amount);
}

/** Played backwards: what started at rest now comes to rest. */
export function reversed(easing: Easing): Easing {
  return (share) => 1 - easing(1 - share);
}

/**
 * How long a trip with `suction` has to take, so that it cruises at `speed`
 * once it is done speeding up. Then a trip that ends at that speed joins one
 * that starts at it.
 */
export function cruiseDuration(
  length: number,
  speed: number,
  amount: number,
): number {
  assertShare(amount);
  return (length / speed) * (2 / (2 - amount));
}

function assertShare(amount: number): void {
  if (!(amount >= 0 && amount <= 1)) {
    throw new RangeError(`suction must be from 0 to 1, got ${amount}`);
  }
}
