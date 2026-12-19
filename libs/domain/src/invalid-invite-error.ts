import { DomainError } from './domain-error.js';

/**
 * A guest sign-in whose invite code is not one the demo hands out. One
 * message whatever was sent, so a caller learns nothing about the codes.
 */
export class InvalidInviteError extends DomainError {
  readonly code = 'INVALID_INVITE';

  constructor() {
    super('This invite link is not valid');
  }
}
