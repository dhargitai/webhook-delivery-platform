import type { DeliveryJob } from '@wdp/core';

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
   * Puts `job` back where it came from after `delayMs`, as it is given: a
   * first attempt on its own lane, a retry into `retry.ready`. No call was
   * made, so it keeps the attempt number it had.
   */
  abstract park(job: DeliveryJob, delayMs: number): Promise<void>;
}
