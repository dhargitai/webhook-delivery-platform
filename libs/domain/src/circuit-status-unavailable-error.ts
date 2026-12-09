import { DomainError } from './domain-error.js';

/**
 * An endpoint's circuit could not be read, typically while Redis is down.
 * Its state is then unknown, not broken: deliveries go on, the worker's
 * breaker failing open.
 */
export class CircuitStatusUnavailableError extends DomainError {
  readonly code = 'CIRCUIT_STATUS_UNAVAILABLE';

  constructor(cause: unknown) {
    super('the circuit status cannot be read right now', { cause });
  }
}
