import type { AttemptOutcome, DeliveryJob, RetryPolicy } from '@wdp/core';
import { Delivery } from '@wdp/domain';
import { RequeueError } from '@wdp/messaging';
import type { ConsumeMessage } from 'amqplib';
import type { HandledJob } from './job-message-handler.js';
import type { RetryPublisher } from './retry-publisher.js';

/** What the handler did about the attempt, for the caller to log. */
export type NextStep =
  /** Nothing to do: delivered, or no call was made. */
  | { kind: 'none' }
  /** The job was parked and will be tried again as attempt `attemptNo`. */
  | { kind: 'retry'; attemptNo: number; delayMs: number }
  /** The attempt budget is spent. */
  | { kind: 'exhausted' }
  /** No call was made; the job was put back, to be tried again as it was. */
  | { kind: 'parked'; delayMs: number };

export interface RetryHandled extends HandledJob {
  next: NextStep;
}

export interface RetryHandlerOptions {
  /**
   * Picks the retry tier, and how long a deferred job waits. The delivery
   * decides whether there is a retry at all.
   */
  policy: Pick<RetryPolicy, 'next' | 'parkDelayMs' | 'circuitParkDelay'>;
  /** In [0, 1): picks the jitter bucket. */
  rng: () => number;
  /** Attempts per delivery, the first included (PRD: 8). */
  maxAttempts: number;
}

/**
 * Decides what a failed attempt leads to, instead of letting it end the job.
 *
 * It runs after the attempt and its log record, in this order: publish the
 * retry (or the dead letter), wait for the broker's confirm, resolve. The
 * consumer acks only after it resolves, so a crash in between redelivers the
 * job and the receiver sees the same `webhook-id` again: a duplicate, never a
 * loss.
 *
 * - The `Delivery` state machine decides retry or give up, from the budget.
 *   The policy only says how long a retry waits.
 * - A failure on the last attempt is dead-lettered with its reason instead of
 *   retried.
 * - A deferred attempt made no call, so it uses up no attempt: the job is
 *   parked with the same attempt number, even on its last attempt, and comes
 *   back where it came from. A job denied by an open circuit is parked until
 *   about when the circuit can half-open, never past it, and the wait is added
 *   to what the job carries (`deferredMs`), so `CircuitDeferralBudget` can stop
 *   a circuit that never closes from keeping it circulating. A busy endpoint
 *   frees up at no time it can name: its job waits the short park, uncounted.
 * - A retry is a new attempt, so it starts with no time deferred.
 * - A retry, park or dead letter that cannot be published throws `RequeueError`,
 *   which keeps the original job queued.
 * - Anything the inner handler throws, a malformed message or a log that
 *   cannot be written included, passes through and dead-letters the job.
 */
export class RetryHandler {
  constructor(
    private readonly inner: {
      handle(message: ConsumeMessage): Promise<HandledJob>;
    },
    private readonly retries: RetryPublisher,
    private readonly options: RetryHandlerOptions,
  ) {}

  async handle(message: ConsumeMessage): Promise<RetryHandled> {
    const handled = await this.inner.handle(message);
    const { job, outcome } = handled;
    // No call was made, so there is no attempt to count or to retry.
    if (outcome.kind === 'skipped')
      return { ...handled, next: { kind: 'none' } };
    if (outcome.kind === 'deferred') {
      // Before the state machine: it would count this as an attempt.
      const { policy } = this.options;
      const delayMs =
        outcome.reason === 'circuit_open'
          ? policy.circuitParkDelay(outcome.retryAfterMs)
          : policy.parkDelayMs;
      const parked =
        outcome.reason === 'circuit_open'
          ? { ...job, deferredMs: (job.deferredMs ?? 0) + delayMs }
          : job;
      await this.park(
        () => this.retries.park(parked, delayMs, outcome.reason),
        'could not park the deferred job',
      );
      return { ...handled, next: { kind: 'parked', delayMs } };
    }

    const delivery = Delivery.pending({
      attemptNo: job.attemptNo ?? 1,
      maxAttempts: this.options.maxAttempts,
    });
    delivery.start();
    const event = delivery.recordAttempt({
      success: outcome.kind === 'delivered',
    });

    switch (event.type) {
      case 'attempt-succeeded':
        return { ...handled, next: { kind: 'none' } };
      case 'delivery-exhausted':
        // Only a failed attempt reaches here: success and skip return earlier.
        if (outcome.kind === 'failed') {
          await this.park(
            () => this.retries.deadLetter(job, failureReason(outcome)),
            'could not dead-letter the exhausted delivery',
          );
        }
        return { ...handled, next: { kind: 'exhausted' } };
      case 'attempt-failed':
        return {
          ...handled,
          next: await this.schedule(job, event.attemptNo, event.nextAttemptNo),
        };
    }
  }

  private async schedule(
    job: DeliveryJob,
    failedAttemptNo: number,
    nextAttemptNo: number,
  ): Promise<NextStep> {
    const decision = this.options.policy.next(
      failedAttemptNo,
      this.options.rng,
    );
    if (decision.action === 'dead') {
      // The budget allows a retry that the schedule has no tier for. Guessing
      // a delay would hide a misconfiguration.
      throw new Error(
        `attempt ${failedAttemptNo} has attempts left but the retry schedule has no tier for it`,
      );
    }
    // A new attempt gets the whole circuit deferral budget again.
    const { deferredMs: _spent, ...retry } = job;
    await this.park(
      () =>
        this.retries.retry(
          { ...retry, attemptNo: nextAttemptNo },
          decision.delay,
        ),
      'could not schedule the retry',
    );
    return { kind: 'retry', attemptNo: nextAttemptNo, delayMs: decision.delay };
  }

  /** A publish that fails keeps the original job queued: retried, never lost. */
  private async park(
    publish: () => Promise<void>,
    failure: string,
  ): Promise<void> {
    try {
      await publish();
    } catch (error) {
      throw new RequeueError(failure, { cause: error });
    }
  }
}

/** Why the last attempt failed, in words: the failure kind, then any status and error. */
function failureReason(
  outcome: Extract<AttemptOutcome, { kind: 'failed' }>,
): string {
  return [
    outcome.failure,
    outcome.status === undefined ? undefined : `HTTP ${outcome.status}`,
    outcome.error,
  ]
    .filter((part) => part !== undefined)
    .join(': ');
}
