import { z } from 'zod';
import type { AttemptFilters } from './attempts-api.js';

/**
 * The delivery log's filters as the address holds them, under the API's
 * names. A value that does not parse is dropped rather than refused, so a
 * stale or mistyped link opens the unfiltered log instead of an error page.
 */
const idSchema = z.uuid();

export const attemptSearchSchema = z.object({
  endpoint_id: idSchema.optional().catch(undefined),
  event_id: idSchema.optional().catch(undefined),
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

/** Whether `value` is an id the API would take as a filter (a UUID). */
export function isId(value: string): boolean {
  return idSchema.safeParse(value).success;
}

/** Whether the address narrows the log at all. */
export function isFiltered(search: AttemptSearch): boolean {
  return (
    search.endpoint_id !== undefined ||
    search.event_id !== undefined ||
    search.status !== undefined
  );
}

/** How many filters the address sets, for a control that only counts them. */
export function filterCount(search: AttemptSearch): number {
  return [search.endpoint_id, search.event_id, search.status].filter(
    (value) => value !== undefined,
  ).length;
}
