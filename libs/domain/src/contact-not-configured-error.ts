import { NotFoundError } from './not-found-error.js';

/**
 * The About page's contact address is a setting of the deployment, kept out
 * of the repository: a stack without it has no contact to show.
 */
export class ContactNotConfiguredError extends NotFoundError {
  readonly code = 'CONTACT_NOT_CONFIGURED';

  constructor() {
    super('no contact address is configured here');
  }
}
