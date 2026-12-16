import {
  useInfiniteQuery,
  useIsMutating,
  useMutation,
} from '@tanstack/react-query';
import { useApiClient } from '../endpoints/endpoint-queries.js';
import { type AttemptFilters, listAttempts } from './attempts-api.js';
import { replayEvent } from './replays-api.js';

/** Attempts per request: the API allows up to 200 and defaults to 50. */
const PAGE_SIZE = 100;

/** Where the log under `filters` is cached. */
export const attemptsKey = (filters: AttemptFilters) =>
  ['attempts', filters] as const;

/**
 * The delivery log under `filters`, a page at a time, newest first. The
 * filters are in the key, so a change starts again from the first page
 * instead of mixing pages of two different logs.
 */
export function useAttempts(filters: AttemptFilters) {
  const client = useApiClient();
  return useInfiniteQuery({
    queryKey: attemptsKey(filters),
    queryFn: ({ pageParam }) =>
      listAttempts(client, { filters, cursor: pageParam, limit: PAGE_SIZE }),
    initialPageParam: undefined as string | undefined,
    // `undefined` tells TanStack Query there is no next page.
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}

/** A replay to ask for: one delivery with an endpoint, a whole event without. */
export interface ReplayRequest {
  eventId: string;
  endpointId?: string | undefined;
}

/** Every replay mutation carries this key, so a button can ask if its own is on its way. */
export const replayKey = ['replay'] as const;

/**
 * Asks the API for replays. The outcome goes to `onSettled` from the
 * mutation's own options rather than from `mutate`'s, since TanStack Query
 * calls `mutate`'s callbacks for the latest call only, and two rows may each
 * have a replay on its way. Nothing is refetched: the replay's attempts come
 * in later, through the live feed.
 */
export function useReplay(onSettled: (error: Error | null) => void) {
  const client = useApiClient();
  return useMutation({
    mutationKey: replayKey,
    mutationFn: ({ eventId, endpointId }: ReplayRequest) =>
      replayEvent(client, eventId, endpointId),
    onSettled: (_replayId, error) => onSettled(error),
  });
}

/** Whether a replay of exactly `request` is on its way. */
export function useReplayPending(request: ReplayRequest): boolean {
  return (
    useIsMutating({
      mutationKey: replayKey,
      // The mutation cache holds every mutation's variables as unknown.
      predicate: (mutation) => {
        const asked: unknown = mutation.state.variables;
        return (
          typeof asked === 'object' &&
          asked !== null &&
          'eventId' in asked &&
          asked.eventId === request.eventId &&
          ('endpointId' in asked ? asked.endpointId : undefined) ===
            request.endpointId
        );
      },
    }) > 0
  );
}
