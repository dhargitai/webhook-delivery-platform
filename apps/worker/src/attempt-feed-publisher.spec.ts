import type { StoredAttempt } from '@wdp/core';
import {
  attemptLoggedSchema,
  decodeMessage,
  topologyNames,
} from '@wdp/messaging';
import type { Options } from 'amqplib';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  AttemptFeedPublisher,
  type FeedChannel,
} from './attempt-feed-publisher.js';

interface Published {
  exchange: string;
  routingKey: string;
  content: Buffer;
  options: Options.Publish;
}

/** A channel that keeps what it is given, and can fail or close like a real one. */
class FakeFeedChannel implements FeedChannel {
  readonly published: Published[] = [];
  failWith?: Error;
  private closeListeners: (() => void)[] = [];

  publish(
    exchange: string,
    routingKey: string,
    content: Buffer,
    options: Options.Publish,
  ): boolean {
    if (this.failWith) throw this.failWith;
    this.published.push({ exchange, routingKey, content, options });
    return true;
  }

  once(_event: 'close', listener: () => void): this {
    this.closeListeners.push(listener);
    return this;
  }

  close(): void {
    const listeners = this.closeListeners;
    this.closeListeners = [];
    for (const listener of listeners) listener();
  }
}

const attempt: StoredAttempt = {
  id: '6756f1c2a1b2c3d4e5f60718',
  tenantId: 'tenant-a',
  endpointId: 'endpoint-1',
  eventId: '018f0000-0000-7000-8000-000000000001',
  deliveryId: 'delivery-1',
  attemptNo: 1,
  ts: new Date('2026-12-11T12:00:00.250Z'),
  status: 'success',
  httpStatus: 204,
  latencyMs: 12,
  responseSnippet: '',
};

describe('AttemptFeedPublisher', () => {
  const names = topologyNames('t1');
  let channel: FakeFeedChannel;
  let problems: unknown[];
  let feed: AttemptFeedPublisher;

  beforeEach(() => {
    channel = new FakeFeedChannel();
    problems = [];
    feed = new AttemptFeedPublisher(channel, names, (problem) =>
      problems.push(problem),
    );
  });

  it("publishes the attempt's view under its tenant's routing key", () => {
    feed.publish(attempt);

    expect(channel.published).toHaveLength(1);
    const [message] = channel.published as [Published];
    expect(message.exchange).toBe('t1.attempts');
    expect(message.routingKey).toBe('tenant.tenant-a.attempt');
    expect(decodeMessage(message.content, attemptLoggedSchema)).toEqual({
      tenantId: 'tenant-a',
      attempt: {
        id: '6756f1c2a1b2c3d4e5f60718',
        endpoint_id: 'endpoint-1',
        event_id: '018f0000-0000-7000-8000-000000000001',
        delivery_id: 'delivery-1',
        attempt_no: 1,
        ts: '2026-12-11T12:00:00.250Z',
        status: 'success',
        http_status: 204,
        latency_ms: 12,
        response_snippet: '',
        error: null,
        replay_id: null,
      },
    });
  });

  it('names the attempt and its event, and asks the broker to keep nothing', () => {
    feed.publish(attempt);

    expect(channel.published[0]?.options).toMatchObject({
      messageId: attempt.id,
      correlationId: attempt.eventId,
      contentType: 'application/json',
      persistent: false,
    });
    // Mandatory would have the broker return every attempt of a tenant no
    // dashboard is watching.
    expect(channel.published[0]?.options.mandatory).not.toBe(true);
  });

  it('never throws, so a feed that fails cannot fail a delivery', () => {
    channel.failWith = new Error('Channel closed');

    expect(() => feed.publish(attempt)).not.toThrow();
    expect(problems).toHaveLength(1);
  });

  it('stops publishing once its channel closes, reporting that once rather than per attempt', () => {
    channel.close();

    feed.publish(attempt);
    feed.publish(attempt);
    feed.publish(attempt);

    expect(channel.published).toEqual([]);
    expect(problems).toHaveLength(1);
  });
});
