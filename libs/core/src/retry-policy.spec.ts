import { describe, expect, it } from 'vitest';
import { CIRCUIT_DEFERRAL_BUDGET_MS, RetryPolicy } from './retry-policy.js';

const MIDDLE = () => 0.5;

describe('RetryPolicy.next', () => {
  const policy = new RetryPolicy();

  it.each([
    [1, 0, 5_000],
    [2, 1, 30_000],
    [3, 2, 300_000],
    [4, 3, 1_800_000],
    [5, 4, 7_200_000],
    [6, 5, 18_000_000],
    [7, 6, 36_000_000],
  ])(
    'retries failed attempt %i in tier %i after %i ms',
    (attempt, tier, delay) => {
      expect(policy.next(attempt, MIDDLE)).toEqual({
        action: 'retry',
        delay,
        tier,
        bucket: 1,
      });
    },
  );

  it.each([8, 9, 100])(
    'gives up after the 8th failed attempt (attempt %i)',
    (attempt) => {
      expect(policy.next(attempt, MIDDLE)).toEqual({ action: 'dead' });
    },
  );

  it.each([0, -1, 1.5, Number.NaN])(
    'refuses %s as an attempt number',
    (attempt) => {
      expect(() => policy.next(attempt, MIDDLE)).toThrow(RangeError);
    },
  );
});

describe('RetryPolicy.next jitter', () => {
  const policy = new RetryPolicy();

  it.each([
    [0, 0, 4_000],
    [0.333, 0, 4_000],
    [1 / 3, 1, 5_000],
    [0.5, 1, 5_000],
    [2 / 3, 2, 6_000],
    [0.999999, 2, 6_000],
  ])(
    'rng %d picks bucket %i, so the first tier waits %i ms',
    (r, bucket, delay) => {
      expect(policy.next(1, () => r)).toEqual({
        action: 'retry',
        delay,
        tier: 0,
        bucket,
      });
    },
  );

  it.each([
    [1, [4_000, 5_000, 6_000]],
    [2, [24_000, 30_000, 36_000]],
    [3, [240_000, 300_000, 360_000]],
    [4, [1_440_000, 1_800_000, 2_160_000]],
    [5, [5_760_000, 7_200_000, 8_640_000]],
    [6, [14_400_000, 18_000_000, 21_600_000]],
    [7, [28_800_000, 36_000_000, 43_200_000]],
  ])(
    'spreads the delay of failed attempt %i over 0.8x, 1.0x and 1.2x',
    (attempt, delays) => {
      const seen = [0, 0.5, 0.9].map((r) => {
        const decision = policy.next(attempt, () => r);
        return decision.action === 'retry' ? decision.delay : undefined;
      });

      expect(seen).toEqual(delays);
    },
  );

  it.each([-0.1, 1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses %s from the rng, which must be in [0, 1)',
    (r) => {
      expect(() => policy.next(1, () => r)).toThrow(RangeError);
    },
  );

  it('does not consume randomness when the budget is spent', () => {
    const rng = () => {
      throw new Error('rng must not be called');
    };

    expect(policy.next(8, rng)).toEqual({ action: 'dead' });
  });
});

describe('RetryPolicy time scale and floor', () => {
  const MIDDLE = () => 0.5;

  function delays(policy: RetryPolicy, rng: () => number = MIDDLE) {
    return [1, 2, 3, 4, 5, 6, 7].map((attempt) => {
      const decision = policy.next(attempt, rng);
      return decision.action === 'retry' ? decision.delay : undefined;
    });
  }

  it('compresses the schedule for the demo: scale 30, floor 500 ms', () => {
    const policy = new RetryPolicy({ timeScale: 30, minDelayMs: 500 });

    // 0.5 s, 1 s, 10 s, 1 min, 4 min, 10 min, 20 min. The first tier would
    // be 167 ms without the floor.
    expect(delays(policy)).toEqual([
      500, 1_000, 10_000, 60_000, 240_000, 600_000, 1_200_000,
    ]);
  });

  it('compresses the schedule for tests: scale 1000, floor 20 ms', () => {
    const policy = new RetryPolicy({ timeScale: 1000, minDelayMs: 20 });

    expect(delays(policy)).toEqual([20, 30, 300, 1_800, 7_200, 18_000, 36_000]);
  });

  it('floors every jitter bucket of a tier that scales below the floor', () => {
    const policy = new RetryPolicy({ timeScale: 1000, minDelayMs: 20 });

    // 4, 5 and 6 ms scaled, so all three buckets share one effective delay.
    expect([0, 0.5, 0.9].map((r) => policy.next(1, () => r))).toEqual([
      { action: 'retry', delay: 20, tier: 0, bucket: 0 },
      { action: 'retry', delay: 20, tier: 0, bucket: 1 },
      { action: 'retry', delay: 20, tier: 0, bucket: 2 },
    ]);
  });

  it.each([
    [3, 1_667], // 1666.67 rounds up
    [7, 714], // 714.29 rounds down
  ])('rounds a scaled delay to whole ms (scale %i)', (timeScale, delay) => {
    const policy = new RetryPolicy({ timeScale });

    expect(policy.next(1, MIDDLE)).toEqual({
      action: 'retry',
      delay,
      tier: 0,
      bucket: 1,
    });
  });

  it('scales the jittered delay, not the base', () => {
    const policy = new RetryPolicy({ timeScale: 10 });

    expect(policy.next(1, () => 0.9)).toMatchObject({ delay: 600 });
  });

  it('lets a floor above the delay win', () => {
    const policy = new RetryPolicy({ minDelayMs: 10_000 });

    expect(policy.next(1, MIDDLE)).toMatchObject({ delay: 10_000 });
    expect(policy.next(3, MIDDLE)).toMatchObject({ delay: 300_000 });
  });

  it('leaves the schedule alone by default', () => {
    expect(delays(new RetryPolicy({}))).toEqual(delays(new RetryPolicy()));
    expect(delays(new RetryPolicy())).toEqual([
      5_000, 30_000, 300_000, 1_800_000, 7_200_000, 18_000_000, 36_000_000,
    ]);
  });

  it('keeps tier, bucket and the budget when scaled', () => {
    const policy = new RetryPolicy({ timeScale: 1000, minDelayMs: 20 });

    expect(policy.next(7, () => 0.9)).toEqual({
      action: 'retry',
      delay: 43_200,
      tier: 6,
      bucket: 2,
    });
    expect(policy.next(8, MIDDLE)).toEqual({ action: 'dead' });
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses a time scale of %s',
    (timeScale) => {
      expect(() => new RetryPolicy({ timeScale })).toThrow(RangeError);
    },
  );

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses a minimum delay of %s',
    (minDelayMs) => {
      expect(() => new RetryPolicy({ minDelayMs })).toThrow(RangeError);
    },
  );
});

describe('RetryPolicy.delays', () => {
  it('lists the 21 distinct delays of 7 tiers x 3 buckets, ascending', () => {
    expect(new RetryPolicy().delays()).toEqual([
      4_000, 5_000, 6_000, 24_000, 30_000, 36_000, 240_000, 300_000, 360_000,
      1_440_000, 1_800_000, 2_160_000, 5_760_000, 7_200_000, 8_640_000,
      14_400_000, 18_000_000, 21_600_000, 28_800_000, 36_000_000, 43_200_000,
    ]);
  });

  it('lists each delay once when a floor makes buckets share one: scale 1000, floor 20 ms', () => {
    // The three buckets of the first tier (4, 5 and 6 ms) all floor to 20, so
    // 21 delays become 19 queues. The 30 s tier stays apart: 24, 30 and 36.
    expect(
      new RetryPolicy({ timeScale: 1000, minDelayMs: 20 }).delays(),
    ).toEqual([
      20, 24, 30, 36, 240, 300, 360, 1_440, 1_800, 2_160, 5_760, 7_200, 8_640,
      14_400, 18_000, 21_600, 28_800, 36_000, 43_200,
    ]);
  });

  it('compresses the demo schedule: scale 30, floor 500 ms', () => {
    expect(
      new RetryPolicy({ timeScale: 30, minDelayMs: 500 }).delays(),
    ).toEqual([
      500, 800, 1_000, 1_200, 8_000, 10_000, 12_000, 48_000, 60_000, 72_000,
      192_000, 240_000, 288_000, 480_000, 600_000, 720_000, 960_000, 1_200_000,
      1_440_000,
    ]);
  });

  it.each([
    {},
    { timeScale: 3 },
    { timeScale: 7 },
    { timeScale: 30, minDelayMs: 500 },
    { timeScale: 1000, minDelayMs: 20 },
  ])(
    'contains every delay next() can return, so each one has a queue (%j)',
    (options) => {
      const policy = new RetryPolicy(options);
      const queues = new Set(policy.delays());

      for (const attempt of [1, 2, 3, 4, 5, 6, 7]) {
        for (const r of [0, 0.5, 0.9]) {
          const decision = policy.next(attempt, () => r);
          expect(decision.action).toBe('retry');
          if (decision.action === 'retry') {
            expect(queues.has(decision.delay)).toBe(true);
          }
        }
      }
    },
  );
});

describe('RetryPolicy.parkDelayMs', () => {
  it('is the 5 s of the short delay queue', () => {
    expect(new RetryPolicy().parkDelayMs).toBe(5_000);
  });

  it('is scaled and floored like a retry delay: scale 30, floor 500 ms', () => {
    // 5000 / 30 is 167 ms, so the floor wins.
    expect(
      new RetryPolicy({ timeScale: 30, minDelayMs: 500 }).parkDelayMs,
    ).toBe(500);
  });

  it('is scaled when above the floor: scale 10', () => {
    expect(new RetryPolicy({ timeScale: 10 }).parkDelayMs).toBe(500);
  });
});

describe('RetryPolicy.maxCircuitDeferrals', () => {
  it('allows 8 parks of 5 s, the 40 s budget, by default', () => {
    expect(CIRCUIT_DEFERRAL_BUDGET_MS).toBe(40_000);
    expect(new RetryPolicy().maxCircuitDeferrals).toBe(8);
  });

  it('keeps the budget in real time when the park delay is scaled: scale 30, floor 500 ms', () => {
    // The breaker's cooldown is not scaled, so neither is the budget.
    expect(
      new RetryPolicy({ timeScale: 30, minDelayMs: 500 }).maxCircuitDeferrals,
    ).toBe(80);
  });

  it('keeps the budget in real time at the test scale: scale 1000, floor 20 ms', () => {
    expect(
      new RetryPolicy({ timeScale: 1000, minDelayMs: 20 }).maxCircuitDeferrals,
    ).toBe(2_000);
  });

  it('rounds up, so the parks never add up to less than the budget', () => {
    expect(
      new RetryPolicy({ circuitDeferralBudgetMs: 41_000 }).maxCircuitDeferrals,
    ).toBe(9);
  });

  it('allows a single park for a budget shorter than one park delay', () => {
    expect(
      new RetryPolicy({ circuitDeferralBudgetMs: 1 }).maxCircuitDeferrals,
    ).toBe(1);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects a budget of %s',
    (circuitDeferralBudgetMs) => {
      expect(() => new RetryPolicy({ circuitDeferralBudgetMs })).toThrow(
        RangeError,
      );
    },
  );
});

describe('RetryPolicy.circuitParkDelays', () => {
  it('doubles from the 5 s park up to the 40 s budget by default', () => {
    expect(new RetryPolicy().circuitParkDelays()).toEqual([
      5_000, 10_000, 20_000, 40_000,
    ]);
  });

  it('starts from the scaled park, while the budget stays real time: scale 30, floor 500 ms', () => {
    expect(
      new RetryPolicy({ timeScale: 30, minDelayMs: 500 }).circuitParkDelays(),
    ).toEqual([500, 1_000, 2_000, 4_000, 8_000, 16_000, 32_000]);
  });

  it('starts from the floored park at the test scale: scale 1000, floor 20 ms', () => {
    expect(
      new RetryPolicy({ timeScale: 1000, minDelayMs: 20 }).circuitParkDelays(),
    ).toEqual([20, 40, 80, 160, 320, 640, 1_280, 2_560, 5_120, 10_240, 20_480]);
  });

  it('stops at the longest rung within a smaller budget', () => {
    expect(
      new RetryPolicy({ circuitDeferralBudgetMs: 39_999 }).circuitParkDelays(),
    ).toEqual([5_000, 10_000, 20_000]);
  });

  it('keeps the one park for a budget shorter than it', () => {
    expect(
      new RetryPolicy({ circuitDeferralBudgetMs: 1 }).circuitParkDelays(),
    ).toEqual([5_000]);
  });
});

describe('RetryPolicy.circuitParkDelay', () => {
  const policy = new RetryPolicy();

  it.each([
    [0, 5_000],
    [4_999, 5_000],
    [5_000, 5_000],
    [9_999, 5_000],
    [10_000, 10_000],
    [19_999, 10_000],
    [20_000, 20_000],
    [39_999, 20_000],
    [40_000, 40_000],
    [600_000, 40_000],
  ])(
    'parks a job whose circuit can reopen in %s ms for %s ms: never past the reopening, unless no rung is that short',
    (retryAfterMs, expected) => {
      expect(policy.circuitParkDelay(retryAfterMs)).toBe(expected);
    },
  );

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects a wait of %s',
    (retryAfterMs) => {
      expect(() => policy.circuitParkDelay(retryAfterMs)).toThrow(RangeError);
    },
  );
});
