import type { DeferralReason, DeliveryJob } from '@wdp/core';

/**
 * Where a failed attempt goes next. Each method resolves only once the broker
 * has the copy, so the caller can ack the original afterwards.
 */
export abstract class RetryPublisher {
  /**
   * Parks `job` for `delayMs` before it is delivered again. The job already
   * carries the number of the attempt it will be.
   */
  abstract retry(job: DeliveryJob, delayMs: number): Promise<void>;

  /** Gives up on `job`, whose attempts are spent, and records why. */
  abstract deadLetter(job: DeliveryJob, reason: string): Promise<void>;

  /**
   * Puts `job` back after `delayMs`, as it is given. No call was made, so it
   * keeps the attempt number it had. Where it comes back depends on `reason`:
   * a first attempt to a busy endpoint returns to its own lane; a retry, or
   * any job whose endpoint's circuit is open, returns through `retry.ready`.
   */
  abstract park(
    job: DeliveryJob,
    delayMs: number,
    reason: DeferralReason,
  ): Promise<void>;
}
