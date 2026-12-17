import type { DeliveryJob } from '../dispatch/delivery-publisher.js';
import type { AttemptOutcome } from './delivery-attempt.js';

/**
 * Bounds how long one attempt may wait on an open circuit without being
 * counted.
 *
 * A job denied by an open circuit is parked until about when the circuit can
 * half-open, and comes back without using up an attempt, so a short outage
 * costs the delivery nothing. But the circuit of an endpoint that never
 * answers never closes, and its jobs would circulate forever. So each attempt
 * may wait at most `budgetMs` in all (the job carries what it has waited,
 * `deferredMs`). When the breaker says the circuit reopens later than the
 * budget left, waiting would only end in a failure, so the denial counts as a
 * failed attempt at once; so does any denial once the budget is spent. The job
 * then moves through the retry tiers, and ends in the DLQ like any other
 * failure.
 *
 * Only an open circuit counts. A busy endpoint (concurrency cap or rate
 * limit) frees up by itself, and its deferrals never use up an attempt.
 */
export class CircuitDeferralBudget {
  constructor(
    private readonly inner: {
      attempt(job: DeliveryJob): Promise<AttemptOutcome>;
    },
    private readonly budgetMs: number,
  ) {
    if (!Number.isInteger(budgetMs) || budgetMs < 1) {
      throw new RangeError(
        `budgetMs must be a positive integer, got ${budgetMs}`,
      );
    }
  }

  async attempt(job: DeliveryJob): Promise<AttemptOutcome> {
    const outcome = await this.inner.attempt(job);
    if (outcome.kind !== 'deferred' || outcome.reason !== 'circuit_open') {
      return outcome;
    }
    const leftMs = this.budgetMs - (job.deferredMs ?? 0);
    if (leftMs > 0 && outcome.retryAfterMs <= leftMs) return outcome;
    // No call was made, so there is no status, snippet or latency to report.
    return {
      kind: 'failed',
      failure: 'circuit_open',
      error: `circuit reopens in ${seconds(outcome.retryAfterMs, Math.ceil)}, past the ${seconds(Math.max(leftMs, 0), Math.floor)} left of the ${seconds(this.budgetMs, Math.floor)} deferral budget`,
      latencyMs: 0,
    };
  }
}

/**
 * `ms` in seconds for a person to read in the attempt log: whole seconds from
 * 10 s up, tenths below (so a short budget does not read as none), rounded by
 * `round`. The reopening rounds up and the time left down, so the first never
 * reads as within the second.
 */
function seconds(ms: number, round: (x: number) => number): string {
  const value = ms >= 10_000 ? round(ms / 1_000) : round(ms / 100) / 10;
  return `${value} s`;
}
