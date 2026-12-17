import Card from '@mui/material/Card';
import CardActions from '@mui/material/CardActions';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { Link } from '@tanstack/react-router';
import { CIRCUIT_POLL_LIST_MS, CircuitChip } from './circuit-chip.js';
import { EndpointActions } from './endpoint-actions.js';
import type { Endpoint } from './endpoints-api.js';

interface EndpointCardsProps {
  endpoints: Endpoint[];
}

/**
 * The endpoint list on a phone: a card per endpoint, where the grid's six
 * columns would leave each one a few letters wide.
 */
export function EndpointCards({ endpoints }: EndpointCardsProps) {
  if (endpoints.length === 0) {
    return <Typography color="text.secondary">No endpoints yet</Typography>;
  }
  return (
    <Stack component="ul" aria-label="Endpoints" spacing={2} sx={listReset}>
      {endpoints.map((endpoint) => (
        <li key={endpoint.id}>
          <EndpointCard endpoint={endpoint} />
        </li>
      ))}
    </Stack>
  );
}

/** A list without its bullets and indent, which the cards stand in for. */
const listReset = { listStyle: 'none', m: 0, p: 0 } as const;

function EndpointCard({ endpoint }: { endpoint: Endpoint }) {
  return (
    <Card variant="outlined">
      <CardContent sx={{ pb: 1 }}>
        <Stack spacing={1}>
          <Typography sx={{ wordBreak: 'break-all' }}>
            <Link to="/endpoints/$id" params={{ id: endpoint.id }}>
              {endpoint.url}
            </Link>
          </Typography>
          {endpoint.description !== null && (
            <Typography variant="body2" color="text.secondary">
              {endpoint.description}
            </Typography>
          )}
          <Stack
            direction="row"
            spacing={1}
            useFlexGap
            sx={{ alignItems: 'center', flexWrap: 'wrap' }}
          >
            <Chip
              size="small"
              label={endpoint.status}
              color={endpoint.status === 'active' ? 'success' : 'default'}
            />
            <CircuitChip
              endpointId={endpoint.id}
              pollMs={CIRCUIT_POLL_LIST_MS}
            />
          </Stack>
          <Typography variant="caption" color="text.secondary">
            Created {endpoint.createdAt.toLocaleString()}
          </Typography>
        </Stack>
      </CardContent>
      <CardActions sx={{ pt: 0 }}>
        <EndpointActions endpoint={endpoint} />
      </CardActions>
    </Card>
  );
}
