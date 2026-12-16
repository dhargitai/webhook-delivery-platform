import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogContentText from '@mui/material/DialogContentText';
import DialogTitle from '@mui/material/DialogTitle';
import Snackbar from '@mui/material/Snackbar';
import Stack from '@mui/material/Stack';
import { useState } from 'react';
import { useDeleteEndpoint, useUpdateEndpoint } from './endpoint-queries.js';
import type { Endpoint } from './endpoints-api.js';

interface EndpointActionsProps {
  endpoint: Endpoint;
}

/** A list row's actions: switch the endpoint on or off, or delete it. */
export function EndpointActions({ endpoint }: EndpointActionsProps) {
  const update = useUpdateEndpoint();
  const remove = useDeleteEndpoint();
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const next = endpoint.status === 'active' ? 'disabled' : 'active';

  function toggle() {
    update.mutate(
      { id: endpoint.id, changes: { status: next } },
      {
        onError: () =>
          setFailure(
            next === 'disabled'
              ? 'Could not disable the endpoint'
              : 'Could not enable the endpoint',
          ),
      },
    );
  }

  function confirmDelete() {
    setConfirming(false);
    remove.mutate(endpoint.id, {
      onError: () => setFailure('Could not delete the endpoint'),
    });
  }

  return (
    <>
      <Stack direction="row" spacing={1}>
        <Button size="small" onClick={toggle} disabled={update.isPending}>
          {next === 'disabled' ? 'Disable' : 'Enable'}
        </Button>
        <Button
          size="small"
          color="error"
          onClick={() => setConfirming(true)}
          disabled={remove.isPending}
        >
          Delete
        </Button>
      </Stack>
      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        aria-labelledby={`delete-${endpoint.id}-title`}
      >
        <DialogTitle id={`delete-${endpoint.id}-title`}>
          Delete endpoint?
        </DialogTitle>
        <DialogContent>
          <DialogContentText>
            {endpoint.url} and its subscriptions will be deleted, and it gets no
            more deliveries. This cannot be undone.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirming(false)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={confirmDelete}>
            Delete
          </Button>
        </DialogActions>
      </Dialog>
      <Snackbar
        open={failure !== null}
        autoHideDuration={6000}
        onClose={() => setFailure(null)}
      >
        <Alert severity="error" onClose={() => setFailure(null)}>
          {failure}
        </Alert>
      </Snackbar>
    </>
  );
}
