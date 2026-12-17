import Chip from '@mui/material/Chip';
import { useEffect, useState } from 'react';
import { ApiError } from '../api/api-client.js';
import { useCircuit } from './endpoint-queries.js';
import type { Circuit } from './endpoints-api.js';

/** How often the endpoint's own page reads its circuit again. */
export const CIRCUIT_POLL_PAGE_MS = 5_000;

/**
 * How often the list reads each endpoint's circuit again: less often than the
 * page, since it is one request per endpoint (there is no list form).
 */
export const CIRCUIT_POLL_LIST_MS = 15_000;

interface CircuitChipProps {
  endpointId: string;
  pollMs: number;
}

/**
 * The endpoint's circuit, kept current by polling. An open circuit counts
 * down to when it can reopen and then reads half-open, as the API would report
 * it: the breaker enters half-open lazily, on the next delivery.
 */
export function CircuitChip({ endpointId, pollMs }: CircuitChipProps) {
  const circuit = useCircuit(endpointId, pollMs);
  const now = useNow(circuit.data?.state === 'open');

  if (circuit.isPending) return null;
  if (circuit.isError) {
    // The endpoint is gone: its page or row says so, not the chip.
    if (circuit.error instanceof ApiError && circuit.error.status === 404) {
      return null;
    }
    return <Chip size="small" label="Circuit unknown" />;
  }
  return <CircuitStateChip circuit={circuit.data} now={now} />;
}

function CircuitStateChip({ circuit, now }: { circuit: Circuit; now: number }) {
  if (circuit.state === 'closed') {
    return <Chip size="small" color="success" label="Circuit closed" />;
  }
  const title = `Cooldown level ${circuit.level}`;
  const remainingMs = circuit.openUntil.getTime() - now;
  if (circuit.state === 'half_open' || remainingMs <= 0) {
    return (
      <Chip
        size="small"
        color="warning"
        label="Circuit half-open"
        title={title}
      />
    );
  }
  return (
    <Chip
      size="small"
      color="error"
      label={`Circuit open, reopens in ${Math.ceil(remainingMs / 1_000)} s`}
      title={title}
    />
  );
}

/** The current time, ticking every second while `ticking`. */
function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [ticking]);
  return now;
}
