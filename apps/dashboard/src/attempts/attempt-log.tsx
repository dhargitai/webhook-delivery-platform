import Alert from '@mui/material/Alert';
import Chip from '@mui/material/Chip';
import LinearProgress from '@mui/material/LinearProgress';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useMemo } from 'react';
import { useEndpoints } from '../endpoints/endpoint-queries.js';
import { useAttempts } from './attempt-queries.js';
import type { Attempt, AttemptFilters } from './attempts-api.js';

interface AttemptLogProps {
  filters: AttemptFilters;
}

/** The tenant's delivery attempts under `filters`, newest first. */
export function AttemptLog({ filters }: AttemptLogProps) {
  const log = useAttempts(filters);
  const endpointUrls = useEndpointUrls();
  const attempts = useMemo(
    () => log.data?.pages.flatMap((page) => page.attempts) ?? [],
    [log.data],
  );
  return (
    <Stack spacing={2}>
      <Typography variant="h5" component="h2">
        Delivery log
      </Typography>
      {log.isPending ? (
        <LinearProgress aria-label="Loading the delivery log" />
      ) : log.isError ? (
        <Alert severity="error">
          Could not load the delivery log. Reload the page to try again.
        </Alert>
      ) : attempts.length === 0 ? (
        <Typography color="text.secondary">No delivery attempts yet</Typography>
      ) : (
        <List aria-label="Delivery attempts" disablePadding>
          {attempts.map((attempt) => (
            <AttemptRow
              key={attempt.id}
              attempt={attempt}
              endpointUrl={endpointUrls.get(attempt.endpointId)}
            />
          ))}
        </List>
      )}
    </Stack>
  );
}

/**
 * Each endpoint's URL by id, to name an attempt's endpoint. Until the
 * endpoints load, or for one deleted since, the row shows the id instead.
 */
function useEndpointUrls(): Map<string, string> {
  const endpoints = useEndpoints();
  return useMemo(
    () => new Map(endpoints.data?.map((e) => [e.id, e.url]) ?? []),
    [endpoints.data],
  );
}

interface AttemptRowProps {
  attempt: Attempt;
  endpointUrl: string | undefined;
}

function AttemptRow({ attempt, endpointUrl }: AttemptRowProps) {
  return (
    <ListItem divider>
      <Stack spacing={0.5} sx={{ width: '100%' }}>
        <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
          <Chip
            size="small"
            label={attempt.status}
            color={attempt.status === 'success' ? 'success' : 'error'}
          />
          <Typography variant="body2">{attempt.ts.toLocaleString()}</Typography>
          <Typography variant="body2" sx={{ flexGrow: 1 }}>
            {endpointUrl ?? attempt.endpointId}
          </Typography>
          <Typography variant="body2">Attempt {attempt.attemptNo}</Typography>
          {attempt.httpStatus !== null && (
            <Typography variant="body2">HTTP {attempt.httpStatus}</Typography>
          )}
          <Typography variant="body2">{attempt.latencyMs} ms</Typography>
        </Stack>
        <Typography variant="caption" color="text.secondary">
          Event {attempt.eventId}
        </Typography>
        {attempt.error !== null && (
          <Typography variant="body2" color="error">
            {attempt.error}
          </Typography>
        )}
      </Stack>
    </ListItem>
  );
}
