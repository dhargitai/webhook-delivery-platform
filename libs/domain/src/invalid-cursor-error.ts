import { DomainError } from './domain-error.js';

/**
 * A pagination cursor that is not one the API issued: not decodable, or not
 * the shape of a position. Says nothing more, since a cursor is opaque.
 */
export class InvalidCursorError extends DomainError {
  readonly code = 'INVALID_CURSOR';

  constructor(options?: ErrorOptions) {
    super('cursor is malformed', options);
  }
}
