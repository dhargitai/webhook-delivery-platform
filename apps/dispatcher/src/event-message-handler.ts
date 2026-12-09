import type { DispatchableEvent } from '@wdp/core';
import { decodeMessage, eventPublishedSchema } from '@wdp/messaging';
import type { ConsumeMessage } from 'amqplib';

/**
 * Turns a message from the dispatch queue into a dispatch, in two steps, so
 * the decoded event (its tenant included) is known to whoever reports how
 * the dispatch went, even when it fails.
 */
export class EventMessageHandler {
  constructor(
    private readonly dispatcher: {
      handle(event: DispatchableEvent): Promise<number>;
    },
  ) {}

  /**
   * Reads the event a message carries. Throws `MalformedMessageError` for a
   * body that is not a valid event: retrying cannot fix it.
   */
  decode(message: ConsumeMessage): DispatchableEvent {
    const { eventId, tenantId, eventType, payload, replayId, endpointId } =
      decodeMessage(message.content, eventPublishedSchema);
    return {
      eventId,
      tenantId,
      eventType,
      payload,
      ...(replayId !== undefined && { replayId }),
      ...(endpointId !== undefined && { endpointId }),
    };
  }

  /** Returns how many delivery jobs the event produced. */
  dispatch(event: DispatchableEvent): Promise<number> {
    return this.dispatcher.handle(event);
  }
}
