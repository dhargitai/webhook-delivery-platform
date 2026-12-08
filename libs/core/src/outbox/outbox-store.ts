/**
 * An accepted event waiting in the outbox to be handed to the broker: the
 * event itself, or a replay of it.
 */
export interface OutboxEvent {
  eventId: string;
  tenantId: string;
  eventType: string;
  payload: unknown;
  createdAt: Date;
  /** Set when this is a replay of the event, which its own outbox keeps. */
  replay?: {
    replayId: string;
    /** Narrows the replay to the delivery to this one endpoint. */
    endpointId?: string;
  };
}

/**
 * The id the outbox keeps a row under: a replay's own, since one event can be
 * replayed many times, or else the event's.
 */
export function outboxId(event: OutboxEvent): string {
  return event.replay?.replayId ?? event.eventId;
}

export interface OutboxBatch {
  /** Oldest first. These events are locked: no other batch can take them. */
  events: OutboxEvent[];
  /**
   * Records the rows as published, by their `outboxId`. Takes effect only if
   * the batch's work finishes.
   */
  markPublished(ids: string[]): Promise<void>;
}

export abstract class OutboxStore {
  /**
   * Locks up to `limit` unpublished events, runs `work` on them, and commits
   * what `work` recorded once it resolves. If `work` throws, everything it
   * recorded is rolled back and the events stay unpublished.
   *
   * Concurrent calls never receive the same event, and a call never waits for
   * events another call holds.
   */
  abstract processBatch<T>(
    limit: number,
    work: (batch: OutboxBatch) => Promise<T>,
  ): Promise<T>;
}
