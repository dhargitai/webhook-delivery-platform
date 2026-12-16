import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import { useNavigate } from '@tanstack/react-router';
import { type ChangeEvent, useState } from 'react';
import { useEndpoints } from '../endpoints/endpoint-queries.js';
import { type AttemptSearch, isFiltered, isId } from './attempt-search.js';

interface AttemptFiltersBarProps {
  /** The filters the address holds: the one source of truth. */
  search: AttemptSearch;
}

/**
 * The delivery log's filters. Each change goes into the address (one
 * history entry each, so Back undoes it), and the log follows the address.
 */
export function AttemptFiltersBar({ search }: AttemptFiltersBarProps) {
  const navigate = useNavigate({ from: '/attempts' });
  const setFilter = (change: Partial<AttemptSearch>) =>
    navigate({ search: (previous) => ({ ...previous, ...change }) });

  return (
    <Stack
      direction="row"
      spacing={2}
      sx={{ alignItems: 'flex-start', flexWrap: 'wrap' }}
    >
      <EndpointFilter
        value={search.endpoint_id}
        onChange={(endpoint_id) => void setFilter({ endpoint_id })}
      />
      <TextField
        id="attempt-status-filter"
        select
        label="Status"
        size="small"
        value={search.status ?? ''}
        onChange={(event: ChangeEvent<HTMLInputElement>) =>
          void setFilter({ status: statusOf(event.target.value) })
        }
        slotProps={nativeSelect}
      >
        <option value="">Any status</option>
        <option value="success">Succeeded</option>
        <option value="failure">Failed</option>
      </TextField>
      <EventIdFilter
        value={search.event_id}
        onChange={(event_id) => void setFilter({ event_id })}
      />
      <Button
        disabled={!isFiltered(search)}
        onClick={() => void navigate({ search: {} })}
      >
        Clear filters
      </Button>
    </Stack>
  );
}

/**
 * A native select, its label always raised: its default choice has an empty
 * value, which MUI takes for an empty field and would lay the label over.
 */
const nativeSelect = {
  select: { native: true },
  inputLabel: { shrink: true },
} as const;

function statusOf(value: string): AttemptSearch['status'] {
  return value === 'success' || value === 'failure' ? value : undefined;
}

interface FilterProps {
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}

/** The tenant's endpoints by URL; an id it does not list still shows. */
function EndpointFilter({ value, onChange }: FilterProps) {
  const endpoints = useEndpoints();
  const listed = endpoints.data ?? [];
  // A link may name an endpoint deleted since, or one not loaded yet: the
  // select still shows what the log is filtered by, as the bare id.
  const unlisted =
    value !== undefined && !listed.some((endpoint) => endpoint.id === value);
  return (
    <TextField
      id="attempt-endpoint-filter"
      select
      label="Endpoint"
      size="small"
      value={value ?? ''}
      onChange={(event: ChangeEvent<HTMLInputElement>) =>
        onChange(event.target.value === '' ? undefined : event.target.value)
      }
      slotProps={nativeSelect}
      sx={{ minWidth: 280 }}
    >
      <option value="">All endpoints</option>
      {listed.map((endpoint) => (
        <option key={endpoint.id} value={endpoint.id}>
          {endpoint.url}
        </option>
      ))}
      {unlisted && <option value={value}>{value}</option>}
    </TextField>
  );
}

/**
 * The event id as typed. Only an empty field or a whole id changes the
 * filter, so the log does not refetch on every keystroke nor send the API
 * an id it would refuse; anything else is pointed out and left unapplied.
 */
function EventIdFilter({ value, onChange }: FilterProps) {
  const [draft, setDraft] = useState(value ?? '');
  const [applied, setApplied] = useState(value);
  // The address changed without this field (Clear filters, Back): show what
  // it holds now. Adjusted while rendering, as React advises for state that
  // follows a prop, rather than in an effect that would render twice.
  if (value !== applied) {
    setApplied(value);
    if (value !== filterOf(draft)) setDraft(value ?? '');
  }
  const isWhole = draft === '' || isId(draft);
  return (
    <TextField
      id="attempt-event-filter"
      label="Event id"
      size="small"
      value={draft}
      onChange={(event: ChangeEvent<HTMLInputElement>) => {
        const next = event.target.value.trim();
        setDraft(next);
        if (next === '' || isId(next)) onChange(filterOf(next));
      }}
      error={!isWhole}
      helperText={isWhole ? undefined : 'Enter a whole event id'}
      sx={{ minWidth: 340 }}
    />
  );
}

/** The filter a field's text stands for: none when it is empty. */
function filterOf(draft: string): string | undefined {
  return draft === '' ? undefined : draft;
}
