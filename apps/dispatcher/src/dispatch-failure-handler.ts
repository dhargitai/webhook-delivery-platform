import { inspect } from 'node:util';
import type { DispatchableEvent } from '@wdp/core';
import { DISPATCH_ATTEMPT_HEADER, RequeueError } from '@wdp/messaging';
import type { ConsumeMessage } from 'amqplib';
import type { DispatchRetryPublisher } from './dispatch-retry-publisher.js';

export interface DispatchFailureObserver {
  /** The event was parked and will be dispatched again as attempt `nextAttempt`. */
  onRetryScheduled(
    event: DispatchableEvent,
    message: ConsumeMessage,
    nextAttempt: number,
    error: unknown,
  ): void;
  /** The attempts ran out: the event was dead-lettered. */
  onExhausted(
    event: DispatchableEvent,
    message: ConsumeMessage,
    attempts: number,
    error: unknown,
  ): void;
}

/** An event that was dispatched, and how many delivery jobs it produced. */
export interface Dispatched {
  event: DispatchableEvent;
  jobs: number;
}

export interface DispatchFailureOptions extends DispatchFailureObserver {
  /** Dispatch tries per event, the first one included. */
  maxAttempts: number;
}

/**
 * Decides what a failed dispatch leads to, instead of letting the consumer
 * dead-letter the whole event on the first error.
 *
 * - A malformed message is rethrown: no retry can fix it, so it is
 *   dead-lettered at once. It is decoded before anything is dispatched, so
 *   every failure past that point knows its event.
 * - Anything else is treated as transient. The event is parked in the retry
 *   queue and dispatched again as a whole. Job ids are deterministic, so jobs
 *   that already went out come out again under the same ids.
 * - Past `maxAttempts` it is dead-lettered with the reason, so a persistent
 *   failure ends visibly instead of looping.
 *
 * The copy is confirmed by the broker before this returns, so the consumer's
 * ack comes after it: a crash in between duplicates the event, never loses it.
 * If even the copy cannot be published, `RequeueError` keeps the original.
 */
export class DispatchFailureHandler {
  constructor(
    private readonly inner: {
      /** Throws `MalformedMessageError` for a body that is not a valid event. */
      decode(message: ConsumeMessage): DispatchableEvent;
      dispatch(event: DispatchableEvent): Promise<number>;
    },
    private readonly retries: DispatchRetryPublisher,
    private readonly options: DispatchFailureOptions,
  ) {}

  /** Returns the event and how many jobs it produced, or `undefined` if it was parked or given up on. */
  async handle(message: ConsumeMessage): Promise<Dispatched | undefined> {
    // Outside the try: a malformed message propagates to the consumer.
    const event = this.inner.decode(message);
    try {
      return { event, jobs: await this.inner.dispatch(event) };
    } catch (error) {
      await this.park(event, message, error);
      return undefined;
    }
  }

  private async park(
    event: DispatchableEvent,
    message: ConsumeMessage,
    error: unknown,
  ): Promise<void> {
    const attempt = attemptOf(message);
    const exhausted = attempt >= this.options.maxAttempts;
    try {
      if (exhausted) {
        await this.retries.deadLetter(message, reasonOf(error));
      } else {
        await this.retries.retry(message, attempt + 1);
      }
    } catch (publishError) {
      throw new RequeueError('could not park the failed event', {
        cause: publishError,
      });
    }
    // Outside the try: a failing observer must not requeue an event that is
    // already safely parked.
    if (exhausted) {
      this.options.onExhausted(event, message, attempt, error);
    } else {
      this.options.onRetryScheduled(event, message, attempt + 1, error);
    }
  }
}

/** The attempt a message is on. A missing or nonsensical header means the first. */
function attemptOf(message: ConsumeMessage): number {
  const value: unknown = message.properties.headers?.[DISPATCH_ATTEMPT_HEADER];
  return typeof value === 'number' && Number.isInteger(value) && value >= 1
    ? value
    : 1;
}

/** Something thrown, as text: anything can be thrown, not only errors. */
function describe(thrown: unknown): string {
  if (thrown instanceof Error) return thrown.message;
  return typeof thrown === 'string' ? thrown : inspect(thrown);
}

/** The error's message followed by its causes', since a wrapper alone says little. */
function reasonOf(error: unknown): string {
  const parts: string[] = [];
  for (let current = error; current !== undefined;) {
    parts.push(describe(current));
    current = current instanceof Error ? current.cause : undefined;
  }
  return parts.join(': ');
}
