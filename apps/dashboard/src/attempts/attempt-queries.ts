import { useInfiniteQuery } from '@tanstack/react-query';
import { useApiClient } from '../endpoints/endpoint-queries.js';
import { type AttemptFilters, listAttempts } from './attempts-api.js';

/** Attempts per request: the API allows up to 200 and defaults to 50. */
const PAGE_SIZE = 100;

/**
 * The delivery log under `filters`, a page at a time, newest first. The
 * filters are in the key, so a change starts again from the first page
 * instead of mixing pages of two different logs.
 */
export function useAttempts(filters: AttemptFilters) {
  const client = useApiClient();
  return useInfiniteQuery({
    queryKey: ['attempts', filters],
    queryFn: ({ pageParam }) =>
      listAttempts(client, { filters, cursor: pageParam, limit: PAGE_SIZE }),
    initialPageParam: undefined as string | undefined,
    // `undefined` tells TanStack Query there is no next page.
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}
