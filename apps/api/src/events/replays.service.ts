import { EventIdGenerator, ReplayStore } from '@wdp/core';
import { EndpointNotFoundError, EventNotFoundError } from '@wdp/domain';

/**
 * Accepts a replay: stores it in the replays outbox, which the relay
 * publishes, so once this resolves the replay will be dispatched. The
 * delivery keeps its id, so the receiver sees the same `webhook-id`.
 */
export class ReplaysService {
  constructor(
    private readonly store: ReplayStore,
    private readonly ids: EventIdGenerator,
  ) {}

  /** Returns the new replay's id. */
  async replay(
    tenantId: string,
    eventId: string,
    endpointId?: string,
  ): Promise<string> {
    const replayId = this.ids.next();
    const result = await this.store.create({
      replayId,
      tenantId,
      eventId,
      ...(endpointId !== undefined && { endpointId }),
    });
    switch (result) {
      case 'created':
        return replayId;
      case 'event_not_found':
        throw new EventNotFoundError(eventId);
      case 'endpoint_not_found':
        throw new EndpointNotFoundError(endpointId ?? '');
    }
  }
}
