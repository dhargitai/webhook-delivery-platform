/** Gives a number in [0, 1), a new one each time. `Math.random` is one. */
export type Random = () => number;

/**
 * A random generator that always gives the same sequence for the same seed, a
 * whole number. The algorithm is mulberry32: 32 bits of state, which is plenty
 * for a story but not for anything secret.
 *
 * Each call moves the state on by a fixed odd step, which visits every 32-bit
 * value before repeating, then scrambles it so neighbours look unrelated.
 */
export function createRandom(seed: number): Random {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    // `>>> 0` reads the 32 bits as a number from 0 to 2^32 - 1.
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

/**
 * The wait until the next arrival, when arrivals are independent of each other
 * and come `mean` apart on average. Mostly short waits with a few long ones,
 * so traffic comes in clumps, as real traffic does.
 */
export function exponential(random: Random, mean: number): number {
  // 1 - random() is in (0, 1], so the logarithm is never of 0.
  return -mean * Math.log(1 - random());
}

/**
 * A latency-like number: half are below `median`, none are negative, and a few
 * are far above. `spread` 0 always gives the median; at 0.5 the slowest 1% take
 * about 3 times the median, at 1 about 10 times.
 */
export function logNormal(
  random: Random,
  { median, spread }: { median: number; spread: number },
): number {
  // Box-Muller: turns two even random numbers into one from a bell curve
  // around 0. Raising e to it bends the curve: the left side is squeezed
  // towards 0 and the right side stretched into the long tail.
  const bell =
    Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  return median * Math.exp(spread * bell);
}

/** One of `items`, each equally likely. */
export function pick<T>(random: Random, items: readonly T[]): T {
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) throw new RangeError('nothing to pick from');
  return item;
}
