/**
 * The correlation fields every log line about an event or a delivery carries,
 * as the trailing data of Nest's `Logger`. One set of names for every
 * service, so one `event_id` finds the event's lines from ingest to the last
 * attempt.
 */

export interface EventLogContext {
  event_id: string;
  tenant_id: string;
  /** Only on a replay: the key is left out of an original event's lines. */
  replay_id?: string;
}

export interface DeliveryLogContext extends EventLogContext {
  delivery_id: string;
  attempt_no: number;
}

export interface MessageLogContext {
  message_id?: string;
  event_id?: string;
}

export function eventLogContext(event: {
  eventId: string;
  tenantId: string;
  replayId?: string | undefined;
}): EventLogContext {
  return {
    event_id: event.eventId,
    tenant_id: event.tenantId,
    ...(event.replayId !== undefined && { replay_id: event.replayId }),
  };
}

export function deliveryLogContext(job: {
  eventId: string;
  tenantId: string;
  deliveryId: string;
  attemptNo?: number | undefined;
  replayId?: string | undefined;
}): DeliveryLogContext {
  return {
    ...eventLogContext(job),
    delivery_id: job.deliveryId,
    // A first delivery carries no attempt number; only retries set it.
    attempt_no: job.attemptNo ?? 1,
  };
}

/**
 * What a broker message says about itself, for a message whose body could
 * not be read. Our publishers set the message id and put the event id in the
 * correlation id; anything else (a foreign or hand-made message) is left out
 * rather than logged as junk.
 */
export function messageLogContext(properties: {
  messageId?: unknown;
  correlationId?: unknown;
}): MessageLogContext {
  return {
    ...(isPresent(properties.messageId) && {
      message_id: properties.messageId,
    }),
    ...(isPresent(properties.correlationId) && {
      event_id: properties.correlationId,
    }),
  };
}

function isPresent(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}
