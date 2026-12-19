import { DomainError } from './domain-error.js';

/** Another visitor's scene is running: the demo runs one at a time. */
export class DemoBusyError extends DomainError {
  readonly code = 'DEMO_BUSY';

  constructor(
    /** Whole seconds until the running scene's lock expires at the latest; becomes Retry-After. */
    readonly retryAfterSeconds: number,
  ) {
    super(
      `Another visitor's scene is running. Try again in a moment (at most ${retryAfterSeconds} seconds).`,
    );
  }
}
