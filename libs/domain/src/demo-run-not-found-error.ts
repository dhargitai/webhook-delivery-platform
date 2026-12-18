import { NotFoundError } from './not-found-error.js';

/** No such run for this guest: never started, another guest's, or expired. */
export class DemoRunNotFoundError extends NotFoundError {
  readonly code = 'DEMO_RUN_NOT_FOUND';

  constructor(runId: string) {
    super(`demo run ${runId} not found`);
  }
}
