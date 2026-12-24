import {
  CIRCUIT_DEFERRAL_BUDGET_MS,
  RetryPolicy,
} from '@wdp/core/retry-policy';
import { BREAKER_TIME_SCALE } from './circuit-breaker.js';

/**
 * No simulated wait is shorter than this, in ms, however far time is
 * compressed. It is about how long a refused capsule takes back to the loop,
 * half way round it, and to the building again. With shorter waits the capsules
 * would fall further behind their events with every retry.
 */
const MIN_WAIT_MS = 3_500;

/**
 * How many times faster than production retries run, unless told otherwise. A
 * delivery that never gets through then reaches the dead-letter queue after
 * about 45 s of waiting for retries alone, and the last two waits visibly grow.
 */
export const DEFAULT_TIME_SCALE = 2_000;

/**
 * The platform's retry policy, its waits divided by `timeScale`. How long an
 * attempt may wait on an open circuit follows the breaker's scale instead: it
 * only makes sense next to the length of a cooldown.
 */
export function compressedPolicy(timeScale: number): RetryPolicy {
  return new RetryPolicy({
    timeScale,
    minDelayMs: MIN_WAIT_MS,
    circuitDeferralBudgetMs: Math.round(
      CIRCUIT_DEFERRAL_BUDGET_MS / BREAKER_TIME_SCALE,
    ),
  });
}

/**
 * Picks the middle of the policy's three jitter buckets, its base delay. The
 * schedule shows the plan; the simulator rolls the dice.
 */
const middleBucket = () => 0.5;

/** What follows a failed attempt. */
export interface RetryStep {
  /** The attempt that failed, from 1. */
  attempt: number;
  /** The wait before the next attempt; absent when there is none. */
  wait?: { realMs: number; simulatedMs: number };
}

/**
 * The life of a delivery whose every attempt fails, as the platform's own
 * retry policy decides it: this module only asks, so the page cannot show a
 * schedule that production does not follow. `timeScale` divides every wait.
 */
export function retrySchedule(timeScale: number): RetryStep[] {
  const real = new RetryPolicy();
  const simulated = compressedPolicy(timeScale);

  const steps: RetryStep[] = [];
  for (let attempt = 1; ; attempt++) {
    const realNext = real.next(attempt, middleBucket);
    const simulatedNext = simulated.next(attempt, middleBucket);
    if (realNext.action === 'dead' || simulatedNext.action === 'dead') {
      steps.push({ attempt });
      return steps;
    }
    steps.push({
      attempt,
      wait: { realMs: realNext.delay, simulatedMs: simulatedNext.delay },
    });
  }
}
