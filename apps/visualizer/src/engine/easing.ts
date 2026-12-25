/**
 * From the share of a trip's time to the share of its distance, both from 0 to
 * 1. It changes when a capsule is where, never the path itself.
 */
export type Easing = (share: number) => number;

/** The same speed all the way. */
export const even: Easing = (share) => share;

/**
 * Leaves at `kick` times its cruising speed, comes to that speed evenly, and
 * then keeps it. `amount` is the share of the time that this takes: 0 is at
 * cruising speed at once, 1 is only at the very end.
 *
 * Call the cruising speed 1. The speed goes from `kick` to 1 in a straight
 * line, so on average it is half way between them. While that lasts, the
 * capsule gets `(kick - 1) / 2 * amount` further than one that cruises, and it
 * keeps that lead: `lead` below. The distance is a parabola that goes on as the
 * straight line that touches it, so the speed does not jump. Divided by the
 * whole distance, `1 + lead`, it ends at 1.
 */
export function launched(amount: number, kick: number): Easing {
  assertShare(amount);
  assertKick(kick);
  if (amount === 0) return even;
  const lead = leadOf(amount, kick);
  return (share) =>
    (share < amount
      ? kick * share - ((kick - 1) * share * share) / (2 * amount)
      : share + lead) /
    (1 + lead);
}

/**
 * From rest, pulled by a force that stays the same, and then on at an even
 * speed: a launch without a kick.
 */
export function suction(amount: number): Easing {
  return launched(amount, 0);
}

/** From rest to rest, fastest in the middle: a short move up in a line. */
export const gentle: Easing = (share) => share * share * (3 - 2 * share);

/** Played backwards: what started at rest now comes to rest. */
export function reversed(easing: Easing): Easing {
  return (share) => 1 - easing(1 - share);
}

/**
 * How long a trip has to take, so that it cruises at `speed` once it is done
 * speeding up or slowing down. Then a trip that ends at that speed joins one
 * that starts at it. Without a kick it starts from rest, or ends there.
 */
export function cruiseDuration(
  length: number,
  speed: number,
  amount: number,
  kick = 0,
): number {
  assertShare(amount);
  assertKick(kick);
  return length / speed / (1 + leadOf(amount, kick));
}

/** How far it is ahead of one that cruises all the way. Less than 0: behind. */
function leadOf(amount: number, kick: number): number {
  return ((kick - 1) / 2) * amount;
}

function assertKick(kick: number): void {
  if (!(kick >= 0)) {
    throw new RangeError(`kick must be 0 or more, got ${kick}`);
  }
}

function assertShare(amount: number): void {
  if (!(amount >= 0 && amount <= 1)) {
    throw new RangeError(`suction must be from 0 to 1, got ${amount}`);
  }
}
