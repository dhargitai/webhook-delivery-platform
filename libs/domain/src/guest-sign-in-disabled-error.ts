import { NotFoundError } from './not-found-error.js';

/**
 * Guest sign-in is off: no invite code is configured, as on any stack but the
 * public demo. A 404, so the route reads as absent rather than refusing.
 */
export class GuestSignInDisabledError extends NotFoundError {
  readonly code = 'GUEST_SIGN_IN_DISABLED';

  constructor() {
    super('guest sign-in is not available here');
  }
}
