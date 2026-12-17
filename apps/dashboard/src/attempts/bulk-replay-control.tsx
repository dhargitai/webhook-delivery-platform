import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import LinearProgress from '@mui/material/LinearProgress';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useState } from 'react';
import { useEndpoints } from '../endpoints/endpoint-queries.js';
import { useAppDispatch, useAppSelector } from '../store.js';
import type { AttemptSearch } from './attempt-search.js';
import {
  type BulkReplayState,
  bulkReplayCancelled,
  bulkReplayDismissed,
  bulkReplayRequested,
  MAX_BULK_REPLAYS,
} from './bulk-replay-slice.js';

interface BulkReplayControlProps {
  /** The filters the address holds; a run takes their endpoint and event. */
  search: AttemptSearch;
}

/**
 * Starts a bulk replay of the log's failed deliveries, after a confirm, and
 * follows it. The run lives in the store, so it goes on, and shows here,
 * whatever the user does with the filters meanwhile.
 */
export function BulkReplayControl({ search }: BulkReplayControlProps) {
  const run = useAppSelector((state) => state.bulkReplay);
  const dispatch = useAppDispatch();
  const [confirming, setConfirming] = useState(false);

  if (run.phase === 'running') {
    return (
      <Stack spacing={1}>
        <LinearProgress aria-label="Replaying failed deliveries" />
        <Stack
          direction="row"
          spacing={2}
          useFlexGap
          sx={{ alignItems: 'center', flexWrap: 'wrap' }}
        >
          <Typography variant="body2">
            {run.replayed} of at most {MAX_BULK_REPLAYS} replayed
          </Typography>
          <Button size="small" onClick={() => dispatch(bulkReplayCancelled())}>
            Cancel replay
          </Button>
        </Stack>
      </Stack>
    );
  }
  if (run.phase !== 'idle') {
    const { severity, message } = summaryOf(run);
    return (
      <Alert
        severity={severity}
        onClose={() => dispatch(bulkReplayDismissed())}
      >
        {message}
      </Alert>
    );
  }
  return (
    <>
      <Button
        sx={{ alignSelf: 'flex-start' }}
        // A log of successes alone holds no delivery to replay.
        disabled={search.status === 'success'}
        onClick={() => setConfirming(true)}
      >
        Replay failed deliveries
      </Button>
      <ConfirmDialog
        open={confirming}
        search={search}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          dispatch(
            bulkReplayRequested({
              endpointId: search.endpoint_id,
              eventId: search.event_id,
            }),
          );
        }}
      />
    </>
  );
}

interface ConfirmDialogProps {
  open: boolean;
  search: AttemptSearch;
  onCancel: () => void;
  onConfirm: () => void;
}

function ConfirmDialog({
  open,
  search,
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  const endpoints = useEndpoints();
  const endpoint =
    search.endpoint_id === undefined
      ? 'every endpoint'
      : (endpoints.data?.find((e) => e.id === search.endpoint_id)?.url ??
        search.endpoint_id);
  const event =
    search.event_id === undefined ? 'every event' : `event ${search.event_id}`;
  return (
    <Dialog open={open} onClose={onCancel} aria-labelledby="bulk-replay-title">
      <DialogTitle id="bulk-replay-title">
        Replay failed deliveries?
      </DialogTitle>
      <DialogContent>
        <DialogContentText>
          Each delivery to {endpoint}, of {event}, whose latest attempt failed
          is replayed once, at most {MAX_BULK_REPLAYS} of them, newest first.
        </DialogContentText>
        <DialogContentText sx={{ mt: 1 }}>
          A delivery still being retried is replayed too, so its receiver may
          get it twice.
        </DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="contained" onClick={onConfirm}>
          Replay
        </Button>
      </DialogActions>
    </Dialog>
  );
}

const replays = (n: number) => (n === 1 ? '1 replay' : `${n} replays`);

/** How a finished run ended, in words. */
function summaryOf(run: BulkReplayState): {
  severity: 'success' | 'info' | 'error';
  message: string;
} {
  switch (run.phase) {
    case 'cancelled':
      return {
        severity: 'info',
        message: `Bulk replay cancelled after ${replays(run.replayed)}`,
      };
    case 'failed':
      return {
        severity: 'error',
        message: `Bulk replay stopped after ${replays(run.replayed)}: ${run.error ?? 'unknown error'}`,
      };
    default: {
      const done =
        run.replayed === 1
          ? 'Replayed 1 failed delivery'
          : `Replayed ${run.replayed} failed deliveries`;
      return {
        severity: 'success',
        message: run.capped
          ? `${done}. Stopped at the limit of ${MAX_BULK_REPLAYS}; run it again for the rest`
          : done,
      };
    }
  }
}
