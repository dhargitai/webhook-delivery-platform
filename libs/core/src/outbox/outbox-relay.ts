import type { EventPublisher } from './event-publisher.js';
import {
  type OutboxEvent,
  outboxId,
  type OutboxStore,
} from './outbox-store.js';

export interface PublishFailure {
  eventId: string;
  tenantId: string;
  /** Set when the row that failed is a replay of the event. */
  replayId?: string;
  error: unknown;
}

/**
 * Some events in a batch could not be published. The ones that could were
 * published and recorded; the failed ones stay in the outbox for the next run.
 */
export class PartialPublishError extends Error {
  constructor(
    /** How many events of the batch did go out. */
    readonly published: number,
    readonly failures: PublishFailure[],
  ) {
    super(
      `${failures.length} of ${published + failures.length} events could not be published`,
      { cause: failures[0]?.error },
    );
    this.name = new.target.name;
  }
}

export interface OutboxRelayOptions {
  /** Most events taken per run (PRD: 200). */
  batchSize: number;
  /**
   * Told which events went out, once their batch is committed: an event
   * reported here will not be published again. Not called for a run that
   * published nothing.
   */
  onPublished?: (events: OutboxEvent[]) => void;
}

/**
 * Moves accepted events from the outbox to the broker.
 *
 * The order is what makes it safe: publish, wait for the broker's confirm,
 * and only then record "published" in the same transaction that holds the
 * events locked. A crash anywhere in between leaves the events unpublished,
 * so they go out again: duplicates are possible, losses are not. Consumers
 * deduplicate on the event id.
 */
export class OutboxRelay {
  constructor(
    private readonly store: OutboxStore,
    private readonly publisher: EventPublisher,
    private readonly options: OutboxRelayOptions,
  ) {}

  /**
   * Publishes one batch and returns how many events went out. Throws
   * PartialPublishError, after recording the successes, if any failed.
   */
  async runOnce(): Promise<number> {
    const { published, failures } = await this.store.processBatch(
      this.options.batchSize,
      async (batch) => {
        // Publishing starts in creation order, so the broker receives them in it.
        const outcomes = await Promise.all(
          batch.events.map(async (event) => {
            try {
              await this.publisher.publish(event);
              return { event, failure: undefined };
            } catch (error) {
              return { event, failure: { error } };
            }
          }),
        );

        const confirmed = outcomes
          .filter((outcome) => outcome.failure === undefined)
          .map((outcome) => outcome.event);
        await batch.markPublished(confirmed.map(outboxId));

        const failed: PublishFailure[] = [];
        for (const { event, failure } of outcomes) {
          if (failure) {
            failed.push({
              eventId: event.eventId,
              tenantId: event.tenantId,
              ...(event.replay && { replayId: event.replay.replayId }),
              error: failure.error,
            });
          }
        }
        return { published: confirmed, failures: failed };
      },
    );

    // Everything is reported after the commit. Reported inside, an event whose
    // commit then failed would be logged as published and go out again; and
    // throwing inside would roll the successes back and have them published
    // again on every run.
    if (published.length > 0) {
      this.options.onPublished?.(published);
    }
    if (failures.length > 0) {
      throw new PartialPublishError(published.length, failures);
    }
    return published.length;
  }
}
