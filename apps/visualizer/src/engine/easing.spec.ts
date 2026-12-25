import { describe, expect, it } from 'vitest';
import {
  cruiseDuration,
  gentle,
  launched,
  reversed,
  suction,
} from './easing.js';

const STEPS = 1_000;
const AMOUNT = 0.35;

/** How far it goes in each of many equally long steps. */
function stepsOf(easing: (share: number) => number): number[] {
  return Array.from(
    { length: STEPS },
    (_, i) => easing((i + 1) / STEPS) - easing(i / STEPS),
  );
}

describe('suction', () => {
  it.each([0, 0.2, AMOUNT, 0.8, 1])(
    'goes from start to end without ever turning back, at %d',
    (amount) => {
      const easing = suction(amount);

      expect(easing(0)).toBeCloseTo(0);
      expect(easing(1)).toBeCloseTo(1);
      expect(Math.min(...stepsOf(easing))).toBeGreaterThan(0);
    },
  );

  it('starts at rest, gains speed evenly, and then keeps it', () => {
    const steps = stepsOf(suction(AMOUNT));
    const cruise = steps.at(-1)!;

    expect(steps[0]! / cruise).toBeLessThan(0.01);
    // Halfway through speeding up it has half the speed.
    expect(steps[(AMOUNT / 2) * STEPS]! / cruise).toBeCloseTo(0.5, 1);
    expect(steps[AMOUNT * STEPS + 5]! / cruise).toBeCloseTo(1);
  });

  it('has no jolt: its speed never changes suddenly', () => {
    const steps = stepsOf(suction(AMOUNT));
    const cruise = steps.at(-1)!;

    const jumps = steps.slice(1).map((s, i) => Math.abs(s - steps[i]!));

    expect(Math.max(...jumps) / cruise).toBeLessThan(0.01);
  });

  it('is an even speed at 0', () => {
    expect(suction(0)(0.3)).toBeCloseTo(0.3);
  });

  it('refuses an amount that is not a share', () => {
    expect(() => suction(1.1)).toThrow(RangeError);
    expect(() => suction(-0.1)).toThrow(RangeError);
  });
});

describe('launched', () => {
  it('leaves at a multiple of its cruising speed, and loses it evenly', () => {
    const steps = stepsOf(launched(AMOUNT, 3));
    const cruise = steps.at(-1)!;

    expect(steps[0]! / cruise).toBeCloseTo(3, 1);
    // Halfway through slowing down it has lost half of what was too much.
    expect(steps[(AMOUNT / 2) * STEPS]! / cruise).toBeCloseTo(2, 1);
    expect(steps[AMOUNT * STEPS + 5]! / cruise).toBeCloseTo(1);
  });

  it.each([0, 0.5, 1, 3, 6])(
    'goes all the way without a jump, at %d',
    (kick) => {
      const easing = launched(AMOUNT, kick);
      const steps = stepsOf(easing);
      const cruise = steps.at(-1)!;
      const jumps = steps.slice(1).map((s, i) => Math.abs(s - steps[i]!));

      expect(easing(0)).toBeCloseTo(0);
      expect(easing(1)).toBeCloseTo(1);
      expect(Math.min(...steps)).toBeGreaterThan(0);
      expect(Math.max(...jumps) / cruise).toBeLessThan(0.02);
    },
  );

  it('is the suction when it leaves from rest', () => {
    for (const share of [0.1, AMOUNT, 0.9]) {
      expect(launched(AMOUNT, 0)(share)).toBeCloseTo(suction(AMOUNT)(share), 9);
    }
  });

  it('refuses to leave backwards', () => {
    expect(() => launched(AMOUNT, -1)).toThrow(RangeError);
  });
});

describe('gentle', () => {
  it('starts and ends at rest, and is half way at half time', () => {
    const steps = stepsOf(gentle);
    const fastest = Math.max(...steps);

    expect(gentle(0)).toBe(0);
    expect(gentle(0.5)).toBeCloseTo(0.5);
    expect(gentle(1)).toBe(1);
    expect(steps[0]! / fastest).toBeLessThan(0.01);
    expect(steps.at(-1)! / fastest).toBeLessThan(0.01);
    expect(Math.min(...steps)).toBeGreaterThan(0);
  });
});

describe('reversed', () => {
  it('ends the way the other starts', () => {
    const start = stepsOf(suction(AMOUNT));
    const end = stepsOf(reversed(suction(AMOUNT)));

    // The steps are tiny, so they are compared closely.
    end.reverse().forEach((step, i) => {
      expect(step).toBeCloseTo(start[i]!, 9);
    });
  });
});

describe('cruiseDuration', () => {
  it('takes as long as it must to cruise at the speed asked for', () => {
    const length = 5.6;
    const speed = 3;
    const duration = cruiseDuration(length, speed, AMOUNT);

    const lastStep = stepsOf(suction(AMOUNT)).at(-1)!;

    expect((lastStep * length) / (duration / STEPS)).toBeCloseTo(speed);
  });

  it('is shorter after a kick, and ends at the same speed', () => {
    const kicked = cruiseDuration(5.6, 3, AMOUNT, 3);
    const lastStep = stepsOf(launched(AMOUNT, 3)).at(-1)!;

    expect(kicked).toBeLessThan(5.6 / 3);
    expect((lastStep * 5.6) / (kicked / STEPS)).toBeCloseTo(3);
  });
});
