import { RetryPolicy } from '@wdp/core/retry-policy';

/**
 * No simulated wait is shorter than this, in ms, however far time is
 * compressed: a shorter one would be over before a viewer noticed it. The
 * platform's own demo uses the same floor.
 */
const MIN_WAIT_MS = 500;

/**
 * Picks the middle of the policy's three jitter buckets, its base delay. The
 * schedule shows the plan; the simulator will roll real dice.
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
  const simulated = new RetryPolicy({ timeScale, minDelayMs: MIN_WAIT_MS });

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
