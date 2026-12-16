import Alert from '@mui/material/Alert';
import Snackbar from '@mui/material/Snackbar';
import { ApiError } from '../api/api-client.js';

/** What a replay's outcome tells the user, once the API has answered. */
export interface ReplayOutcome {
  severity: 'success' | 'error';
  message: string;
}

/**
 * The outcome of one replay request: queued, or why not. A rate limit says
 * how long to wait when the API says so; another refusal shows the API's
 * own reason, such as an event the retention purge has removed.
 */
export function replayOutcome(error: Error | null): ReplayOutcome {
  if (error === null) return { severity: 'success', message: 'Replay queued' };
  if (error instanceof ApiError && error.status === 429) {
    return {
      severity: 'error',
      message:
        error.retryAfterSeconds === undefined
          ? 'Too many replays, try again shortly'
          : `Too many replays, try again in ${error.retryAfterSeconds} s`,
    };
  }
  if (error instanceof ApiError && error.detail !== undefined) {
    return { severity: 'error', message: error.detail };
  }
  return { severity: 'error', message: 'Could not replay' };
}

interface ReplayFeedbackProps {
  outcome: ReplayOutcome | null;
  onClose: () => void;
}

/**
 * The latest replay's outcome. The log owns it rather than each row, since a
 * virtualized row that scrolls out of view is unmounted with its state.
 */
export function ReplayFeedback({ outcome, onClose }: ReplayFeedbackProps) {
  return (
    <Snackbar open={outcome !== null} autoHideDuration={6000} onClose={onClose}>
      <Alert severity={outcome?.severity ?? 'success'} onClose={onClose}>
        {outcome?.message}
      </Alert>
    </Snackbar>
  );
}
