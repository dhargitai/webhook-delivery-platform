import { useMutation, useQuery } from '@tanstack/react-query';
import { useApiClient } from '../endpoints/endpoint-queries.js';
import { type DemoRun, type DemoScene, getRun, startRun } from './demo-api.js';

/** How often a playing run is read again. */
const POLL_MS = 1_000;
/**
 * Past this a run still `running` has stopped: the API restarted under it.
 * Above the 10 min the site-wide lock lasts at most.
 */
export const STALE_AFTER_MS = 10 * 60_000;

export const isStale = (run: DemoRun, now = Date.now()) =>
  run.state === 'running' && now - run.startedAt.getTime() > STALE_AFTER_MS;

export function useStartRun() {
  const client = useApiClient();
  return useMutation({
    mutationFn: (scene: DemoScene) => startRun(client, scene),
  });
}

/** A run, read again every second while it plays. */
export function useRun(id: string | null) {
  const client = useApiClient();
  return useQuery({
    queryKey: ['demo-runs', id],
    queryFn: () => getRun(client, id ?? ''),
    enabled: id !== null,
    refetchInterval: (query) => {
      const run = query.state.data;
      return run === undefined || (run.state === 'running' && !isStale(run))
        ? POLL_MS
        : false;
    },
  });
}
