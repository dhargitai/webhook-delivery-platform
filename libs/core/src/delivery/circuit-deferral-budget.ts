import type { DeliveryJob } from '../dispatch/delivery-publisher.js';
import type { AttemptOutcome } from './delivery-attempt.js';

/**
 * Bounds how long one attempt may wait on an open circuit without being
 * counted.
 *
 * A job denied by an open circuit is parked and comes back later without
 * using up an attempt, so a short outage costs the delivery nothing. But the
 * circuit of an endpoint that never answers never closes, and its jobs would
 * circulate forever; a first attempt would keep returning to its fresh lane,
 * ahead of other endpoints' jobs. So once an attempt has been parked
 * `maxCircuitDeferrals` times, the next denial counts as a failed attempt.
 * The job then moves through the retry tiers, and ends in the DLQ like any
 * other failure.
 *
 * Only an open circuit counts. A busy endpoint (concurrency cap or rate
 * limit) frees up by itself, and its deferrals never use up an attempt.
 */
export class CircuitDeferralBudget {
  constructor(
    private readonly inner: {
      attempt(job: DeliveryJob): Promise<AttemptOutcome>;
    },
    private readonly maxCircuitDeferrals: number,
  ) {
    if (!Number.isInteger(maxCircuitDeferrals) || maxCircuitDeferrals < 1) {
      throw new RangeError(
        `maxCircuitDeferrals must be a positive integer, got ${maxCircuitDeferrals}`,
      );
    }
  }

  async attempt(job: DeliveryJob): Promise<AttemptOutcome> {
    const outcome = await this.inner.attempt(job);
    const deferrals = job.deferrals ?? 0;
    if (
      outcome.kind !== 'deferred' ||
      outcome.reason !== 'circuit_open' ||
      deferrals < this.maxCircuitDeferrals
    ) {
      return outcome;
    }
    // No call was made, so there is no status, snippet or latency to report.
    return {
      kind: 'failed',
      failure: 'circuit_open',
      error: `deferred ${deferrals} times while the circuit was open`,
      latencyMs: 0,
    };
  }
}
