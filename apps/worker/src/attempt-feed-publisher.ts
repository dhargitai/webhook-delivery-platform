import { type StoredAttempt, toAttemptView } from '@wdp/core';
import {
  type AttemptLogged,
  attemptRoutingKey,
  encodeMessage,
  type TopologyNames,
} from '@wdp/messaging';
import type { Options } from 'amqplib';

/** The part of an amqplib channel the feed needs. */
export interface FeedChannel {
  publish(
    exchange: string,
    routingKey: string,
    content: Buffer,
    options: Options.Publish,
  ): boolean;
  once(event: 'close', listener: () => void): unknown;
}

/**
 * Publishes each logged attempt to the dashboard's live feed, best effort: on
 * a plain channel, with no confirm, nothing awaited and nothing thrown, so
 * the feed can neither slow nor fail a delivery. The dashboard catches up on
 * anything it missed through `GET /v1/attempts`, which serves the same view.
 *
 * Not mandatory: a tenant with no dashboard open has no queue bound, and the
 * broker would otherwise return every one of its attempts. Not persistent: a
 * live view has no use for an attempt that waited out a broker restart.
 *
 * A closed channel is not reopened: the feed stays off until the worker
 * restarts, reported once rather than once per attempt.
 */
export class AttemptFeedPublisher {
  private closed = false;

  constructor(
    private readonly channel: FeedChannel,
    private readonly names: Pick<TopologyNames, 'attemptsExchange'>,
    private readonly onUnavailable: (problem: unknown) => void,
  ) {
    channel.once('close', () => {
      this.closed = true;
      this.onUnavailable(new Error('the attempt feed channel closed'));
    });
  }

  publish(attempt: StoredAttempt): void {
    if (this.closed) return;
    const message: AttemptLogged = {
      tenantId: attempt.tenantId,
      attempt: toAttemptView(attempt),
    };
    try {
      this.channel.publish(
        this.names.attemptsExchange,
        attemptRoutingKey(attempt.tenantId),
        encodeMessage(message),
        {
          persistent: false,
          contentType: 'application/json',
          messageId: attempt.id,
          correlationId: attempt.eventId,
        },
      );
    } catch (error) {
      this.onUnavailable(error);
    }
  }
}
