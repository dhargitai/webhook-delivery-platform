export interface NewReplay {
  /** Chosen by the caller (UUIDv7), so it can answer with it at once. */
  replayId: string;
  tenantId: string;
  eventId: string;
  /** Narrows the replay to the delivery to this endpoint. */
  endpointId?: string;
}

/**
 * How storing a replay went. An event or endpoint of another tenant is not
 * found, exactly like one that does not exist, so ids cannot be probed across
 * tenants. A missing event is reported before a missing endpoint.
 */
export type ReplayCreation =
  'created' | 'event_not_found' | 'endpoint_not_found';

/**
 * Persistence port for replays. A stored replay is durably accepted: the
 * relay publishes it, so it will be dispatched.
 */
export abstract class ReplayStore {
  abstract create(replay: NewReplay): Promise<ReplayCreation>;
}
