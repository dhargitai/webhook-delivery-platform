import { DomainError } from './domain-error.js';

/**
 * A dashboard login whose email or password is wrong. One error and one
 * message for both, so a caller cannot tell an unknown email from a wrong
 * password.
 */
export class InvalidCredentialsError extends DomainError {
  readonly code = 'INVALID_CREDENTIALS';

  constructor() {
    super('Invalid email or password');
  }
}
