import type { AttemptView } from '@wdp/core';
import {
  bufferTime,
  filter,
  groupBy,
  map,
  mergeMap,
  type Observable,
} from 'rxjs';

/** PRD: a tenant's room gets its live attempts at most every 250 ms. */
export const LIVE_FEED_WINDOW_MS = 250;
/** PRD: and at most 100 of them at a time. */
export const LIVE_FEED_MAX_BATCH = 100;

/** One logged attempt and the tenant whose room it goes to. */
export interface TenantAttempt {
  tenantId: string;
  attempt: AttemptView;
}

/** What one push to a tenant's room carries. */
export interface TenantBatch {
  tenantId: string;
  attempts: AttemptView[];
}

export interface BatchOptions {
  windowMs: number;
  maxBatch: number;
  /**
   * Emits a tenant's id when its last dashboard has left. Its group then ends:
   * what it buffered goes out at once, and its window timer stops, so a
   * tenant nobody watches costs nothing. Its next attempt starts a new group.
   */
  released$: Observable<string>;
}

/**
 * Batches the live feed per tenant, so a busy tenant's dashboards get a few
 * pushes a second rather than one per attempt, and one tenant's batch never
 * holds another's attempts. Each tenant has its own windows: they open with
 * the tenant's first attempt, not on a clock shared by every tenant. A window
 * with no attempts sends nothing, and a full batch goes at once.
 */
export function batchPerTenant(
  attempts$: Observable<TenantAttempt>,
  { windowMs, maxBatch, released$ }: BatchOptions,
): Observable<TenantBatch> {
  return attempts$.pipe(
    groupBy(({ tenantId }) => tenantId, {
      duration: (group) =>
        released$.pipe(filter((tenantId) => tenantId === group.key)),
    }),
    mergeMap((group) =>
      group.pipe(
        bufferTime(windowMs, null, maxBatch),
        filter((batch) => batch.length > 0),
        map((batch): TenantBatch => ({
          tenantId: group.key,
          attempts: batch.map(({ attempt }) => attempt),
        })),
      ),
    ),
  );
}
