import { NotFoundError } from './not-found-error.js';

/**
 * The event does not exist, belongs to another tenant, or was purged after
 * its retention. The cases are deliberately indistinguishable, so ids cannot
 * be probed across tenants.
 */
export class EventNotFoundError extends NotFoundError {
  readonly code = 'EVENT_NOT_FOUND';

  constructor(eventId: string) {
    super(`event ${eventId} not found`);
  }
}
