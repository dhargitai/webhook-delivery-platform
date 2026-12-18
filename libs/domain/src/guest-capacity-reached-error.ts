import { DomainError } from './domain-error.js';

/** The demo already has as many live guests as it allows. */
export class GuestCapacityReachedError extends DomainError {
  readonly code = 'GUEST_CAPACITY_REACHED';

  constructor(
    /** Whole seconds until the oldest guest expires; becomes Retry-After. */
    readonly retryAfterSeconds: number,
  ) {
    super(
      `The demo is full right now, try again in ${retryAfterSeconds} seconds`,
    );
  }
}
