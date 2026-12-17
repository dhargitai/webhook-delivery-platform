import Alert from '@mui/material/Alert';
import Chip from '@mui/material/Chip';
import LinearProgress from '@mui/material/LinearProgress';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { DataGrid, type GridColDef } from '@mui/x-data-grid';
import { Link } from '@tanstack/react-router';
import { useCompact } from '../layout/use-compact.js';
import { useRuntime } from '../runtime-context.js';
import { CIRCUIT_POLL_LIST_MS, CircuitChip } from './circuit-chip.js';
import { CreateEndpoint } from './create-endpoint-dialog.js';
import { EndpointCards } from './endpoint-cards.js';
import { EndpointActions } from './endpoint-actions.js';
import { useEndpoints } from './endpoint-queries.js';
import type { Endpoint } from './endpoints-api.js';

// A cell that renders elements is `display: 'flex'`, which centers them on
// the row as the grid centers text; the default stacks them at the top.
const columns: GridColDef<Endpoint>[] = [
  {
    field: 'url',
    display: 'flex',
    headerName: 'URL',
    flex: 2,
    renderCell: ({ row }) => (
      <Link to="/endpoints/$id" params={{ id: row.id }}>
        {row.url}
      </Link>
    ),
  },
  { field: 'description', headerName: 'Description', flex: 1 },
  {
    field: 'status',
    display: 'flex',
    headerName: 'Status',
    width: 120,
    renderCell: ({ row }) => (
      <Chip
        size="small"
        label={row.status}
        color={row.status === 'active' ? 'success' : 'default'}
      />
    ),
  },
  {
    field: 'circuit',
    display: 'flex',
    headerName: 'Circuit',
    width: 240,
    sortable: false,
    filterable: false,
    renderCell: ({ row }) => (
      <CircuitChip endpointId={row.id} pollMs={CIRCUIT_POLL_LIST_MS} />
    ),
  },
  {
    field: 'createdAt',
    headerName: 'Created',
    type: 'dateTime',
    width: 200,
  },
  {
    field: 'actions',
    display: 'flex',
    headerName: 'Actions',
    width: 200,
    sortable: false,
    filterable: false,
    renderCell: ({ row }) => <EndpointActions endpoint={row} />,
  },
];

/** The tenant's endpoints, each linking to its own page. */
export function EndpointList() {
  const { virtualizeGrids } = useRuntime();
  const endpoints = useEndpoints();
  // On a phone the grid's columns would be a few letters wide: cards instead.
  const compact = useCompact();
  return (
    <Stack spacing={2}>
      <Stack
        direction="row"
        spacing={2}
        useFlexGap
        sx={{
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
        }}
      >
        <Typography variant="h5" component="h2">
          Endpoints
        </Typography>
        <CreateEndpoint />
      </Stack>
      {endpoints.isError ? (
        <Alert severity="error">
          Could not load the endpoints. Reload the page to try again.
        </Alert>
      ) : compact ? (
        endpoints.isPending ? (
          <LinearProgress aria-label="Loading the endpoints" />
        ) : (
          <EndpointCards endpoints={endpoints.data} />
        )
      ) : (
        <DataGrid
          rows={endpoints.data ?? []}
          columns={columns}
          loading={endpoints.isPending}
          disableVirtualization={!virtualizeGrids}
          disableRowSelectionOnClick
          localeText={{ noRowsLabel: 'No endpoints yet' }}
          // A progress bar, unlike the default skeleton, is announced as
          // loading, also before the first rows arrive.
          slotProps={{
            loadingOverlay: {
              variant: 'linear-progress',
              noRowsVariant: 'linear-progress',
            },
          }}
          autoHeight
        />
      )}
    </Stack>
  );
}
