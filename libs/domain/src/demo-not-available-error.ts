import { NotFoundError } from './not-found-error.js';

/**
 * Scene runs are for the public demo's guests: off on a stack without the
 * demo's settings, and absent for any other tenant.
 */
export class DemoNotAvailableError extends NotFoundError {
  readonly code = 'DEMO_NOT_AVAILABLE';

  constructor() {
    super('demo scene runs are not available here');
  }
}
