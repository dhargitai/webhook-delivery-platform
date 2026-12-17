import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { Link } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import { ApiError } from '../api/api-client.js';
import { CIRCUIT_POLL_PAGE_MS, CircuitChip } from './circuit-chip.js';
import {
  useEndpoint,
  useReplaceSubscriptions,
  useSubscriptions,
  useUpdateEndpoint,
} from './endpoint-queries.js';
import type { Endpoint } from './endpoints-api.js';

interface EndpointPageProps {
  id: string;
}

/** One endpoint: its details, its description and what it is subscribed to. */
export function EndpointPage({ id }: EndpointPageProps) {
  const endpoint = useEndpoint(id);
  const back = <Link to="/endpoints">Back to endpoints</Link>;

  if (endpoint.isPending) {
    return <CircularProgress aria-label="Loading the endpoint" />;
  }
  if (endpoint.isError) {
    const missing =
      endpoint.error instanceof ApiError && endpoint.error.status === 404;
    return (
      <Stack spacing={2}>
        {back}
        <Alert severity={missing ? 'info' : 'error'}>
          {missing
            ? 'Endpoint not found'
            : 'Could not load the endpoint. Reload the page to try again.'}
        </Alert>
      </Stack>
    );
  }
  return (
    <Stack spacing={3}>
      {back}
      <Stack spacing={1}>
        <Typography variant="h5" component="h2" sx={{ wordBreak: 'break-all' }}>
          {endpoint.data.url}
        </Typography>
        <Stack
          direction="row"
          spacing={2}
          useFlexGap
          sx={{ alignItems: 'center', flexWrap: 'wrap' }}
        >
          <Chip
            size="small"
            label={endpoint.data.status}
            color={endpoint.data.status === 'active' ? 'success' : 'default'}
          />
          <CircuitChip endpointId={id} pollMs={CIRCUIT_POLL_PAGE_MS} />
          <Typography variant="body2" color="text.secondary">
            Created {endpoint.data.createdAt.toLocaleString()}
          </Typography>
          <Link to="/attempts" search={{ endpoint_id: id }}>
            View its delivery log
          </Link>
        </Stack>
      </Stack>
      <DescriptionEditor endpoint={endpoint.data} />
      <SubscriptionsSection id={id} />
    </Stack>
  );
}

/** The message the API gave for `path`, if it refused that field. */
function fieldMessage(error: unknown, path: string): string | undefined {
  return error instanceof ApiError
    ? error.fieldErrors.find((issue) => issue.path === path)?.message
    : undefined;
}

function DescriptionEditor({ endpoint }: { endpoint: Endpoint }) {
  const [draft, setDraft] = useState<string | null>(null);
  const update = useUpdateEndpoint();
  const refused = update.isError
    ? fieldMessage(update.error, 'description')
    : undefined;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (draft === null) return;
    update.mutate(
      {
        id: endpoint.id,
        changes: { description: draft === '' ? null : draft },
      },
      { onSuccess: () => setDraft(null) },
    );
  }

  function cancel() {
    update.reset();
    setDraft(null);
  }

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="h6" component="h3" gutterBottom>
        Description
      </Typography>
      {draft === null ? (
        <Stack
          direction="row"
          spacing={2}
          useFlexGap
          sx={{ alignItems: 'center', flexWrap: 'wrap' }}
        >
          <Typography
            color={endpoint.description ? undefined : 'text.secondary'}
            sx={{ overflowWrap: 'anywhere' }}
          >
            {endpoint.description ?? 'No description'}
          </Typography>
          <Button
            size="small"
            onClick={() => setDraft(endpoint.description ?? '')}
          >
            Edit
          </Button>
        </Stack>
      ) : (
        <Box component="form" onSubmit={save} noValidate>
          <Stack spacing={2}>
            {update.isError && refused === undefined && (
              <Alert severity="error">
                Could not save the description, try again.
              </Alert>
            )}
            <TextField
              label="Description"
              autoFocus
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              error={refused !== undefined}
              helperText={refused ?? 'Leave empty to clear it'}
            />
            <Stack direction="row" spacing={1}>
              <Button
                type="submit"
                variant="contained"
                disabled={update.isPending}
              >
                Save
              </Button>
              <Button onClick={cancel}>Cancel</Button>
            </Stack>
          </Stack>
        </Box>
      )}
    </Paper>
  );
}

function SubscriptionsSection({ id }: { id: string }) {
  const subscriptions = useSubscriptions(id);
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography variant="h6" component="h3" gutterBottom>
        Subscriptions
      </Typography>
      {subscriptions.isPending && (
        <CircularProgress aria-label="Loading the subscriptions" />
      )}
      {subscriptions.isError && (
        <Alert severity="error">
          Could not load the subscriptions. Reload the page to try again.
        </Alert>
      )}
      {subscriptions.isSuccess && (
        // Remounted whenever the stored set changes, so the editor starts
        // again from what the API keeps; a failed save changes nothing
        // stored, so the edits stay.
        <SubscriptionsEditor
          key={subscriptions.data.join('\n')}
          id={id}
          stored={subscriptions.data}
        />
      )}
    </Paper>
  );
}

interface SubscriptionsEditorProps {
  id: string;
  /** The set as the API keeps it, sorted. */
  stored: string[];
}

function SubscriptionsEditor({ id, stored }: SubscriptionsEditorProps) {
  const [eventTypes, setEventTypes] = useState(stored);
  const [entry, setEntry] = useState('');
  const replace = useReplaceSubscriptions(id);
  const changed =
    eventTypes.length !== stored.length ||
    eventTypes.some((eventType) => !stored.includes(eventType));

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const eventType = entry.trim();
    // The API keeps a set: a repeat would change nothing, so it adds nothing.
    if (eventType !== '' && !eventTypes.includes(eventType)) {
      setEventTypes([...eventTypes, eventType]);
    }
    setEntry('');
  }

  const refusals =
    replace.error instanceof ApiError ? replace.error.fieldErrors : [];

  return (
    <Stack spacing={2}>
      {eventTypes.length === 0 ? (
        <Typography color="text.secondary">
          This endpoint receives nothing until it is subscribed to at least one
          event type.
        </Typography>
      ) : null}
      <Stack
        component="ul"
        aria-label="Subscribed event types"
        direction="row"
        sx={{ flexWrap: 'wrap', gap: 1, listStyle: 'none', p: 0, m: 0 }}
      >
        {eventTypes.map((eventType) => (
          <li key={eventType}>
            <Chip
              label={eventType}
              onDelete={() =>
                setEventTypes(eventTypes.filter((t) => t !== eventType))
              }
            />
          </li>
        ))}
      </Stack>
      <Box component="form" onSubmit={add} noValidate>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
          <TextField
            label="Event type"
            size="small"
            value={entry}
            onChange={(event) => setEntry(event.target.value)}
          />
          <Button type="submit">Add</Button>
        </Stack>
      </Box>
      {replace.isError && (
        <Alert severity="error">
          {refusals.length > 0
            ? refusals.map((issue) => issue.message).join('. ')
            : 'Could not save the subscriptions, try again.'}
        </Alert>
      )}
      <Box>
        <Button
          variant="contained"
          disabled={!changed || replace.isPending}
          onClick={() => replace.mutate(eventTypes)}
        >
          Save subscriptions
        </Button>
      </Box>
    </Stack>
  );
}
