import { z } from 'zod';
import type { AttemptFilters } from './attempts-api.js';

/**
 * The delivery log's filters as the address holds them, under the API's
 * names. A value that does not parse is dropped rather than refused, so a
 * stale or mistyped link opens the unfiltered log instead of an error page.
 */
export const attemptSearchSchema = z.object({
  endpoint_id: z.uuid().optional().catch(undefined),
  event_id: z.uuid().optional().catch(undefined),
  status: z.enum(['success', 'failure']).optional().catch(undefined),
});

export type AttemptSearch = z.output<typeof attemptSearchSchema>;

export function filtersOf(search: AttemptSearch): AttemptFilters {
  return {
    endpointId: search.endpoint_id,
    eventId: search.event_id,
    status: search.status,
  };
}
