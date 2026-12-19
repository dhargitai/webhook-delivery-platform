import { DomainError } from './domain-error.js';

/** The visitor's IP address used up what the public demo allows it per hour. */
export class IpRateLimitedError extends DomainError {
  readonly code = 'IP_RATE_LIMITED';

  constructor(
    /** Whole seconds until the limit's window starts afresh; becomes Retry-After. */
    readonly retryAfterSeconds: number,
  ) {
    super(
      `Too many requests from your address. Try again in ${Math.ceil(retryAfterSeconds / 60)} minutes.`,
    );
  }
}
