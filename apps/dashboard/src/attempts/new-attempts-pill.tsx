import Button from '@mui/material/Button';
import { type InfiniteData, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import {
  liveCaughtUp,
  type PendingAttempt,
  pendingShown,
} from '../live/live-slice.js';
import { useAppDispatch, useAppSelector } from '../store.js';
import { attemptsKey } from './attempt-queries.js';
import type { Attempt, AttemptFilters, AttemptPage } from './attempts-api.js';

interface NewAttemptsPillProps {
  filters: AttemptFilters;
  /** The attempts the log has loaded, so the pill counts only others. */
  loaded: Attempt[];
  /** Called once the log holds what the click asked for. */
  onShown: () => void;
}

/**
 * The live attempts the log does not show yet, as one button. Arrivals only
 * change its count, so the rows in view never move on their own; a click
 * puts the new attempts at the top. After a reconnect, or once more arrived
 * than the buffer keeps, the feed has lost some, so a click reloads the log
 * from the API instead.
 */
export function NewAttemptsPill({
  filters,
  loaded,
  onShown,
}: NewAttemptsPillProps) {
  const dispatch = useAppDispatch();
  const queryClient = useQueryClient();
  const { pending, overflowed, gap } = useAppSelector((state) => state.live);
  const fresh = useMemo(() => {
    const shown = new Set(loaded.map((attempt) => attempt.id));
    return pending.filter(
      (attempt) => !shown.has(attempt.id) && matches(attempt, filters),
    );
  }, [pending, loaded, filters]);

  const reload = gap || overflowed;
  if (!reload && fresh.length === 0) return null;

  const show = () => {
    if (reload) {
      // Every cached log may lack what the feed lost, not just this one.
      void queryClient.resetQueries({ queryKey: ['attempts'] });
      dispatch(liveCaughtUp());
    } else {
      const newestFirst = [...fresh]
        .sort((a, b) => b.ts - a.ts || b.id.localeCompare(a.id))
        .map((attempt) => ({ ...attempt, ts: new Date(attempt.ts) }));
      queryClient.setQueryData<InfiniteData<AttemptPage, string | undefined>>(
        attemptsKey(filters),
        (log) => {
          const [first, ...rest] = log?.pages ?? [];
          if (log === undefined || first === undefined) return log;
          // Later pages continue from their own cursors, so only the first
          // page grows; its cursor still points past its last row.
          return {
            ...log,
            pages: [
              { ...first, attempts: [...newestFirst, ...first.attempts] },
              ...rest,
            ],
          };
        },
      );
      dispatch(pendingShown(fresh.map((attempt) => attempt.id)));
    }
    onShown();
  };

  return (
    <Button
      variant="contained"
      size="small"
      onClick={show}
      sx={{ alignSelf: 'center', borderRadius: 999 }}
    >
      {overflowed
        ? '1000+ new'
        : fresh.length > 0
          ? `${fresh.length} new`
          : 'Check for new attempts'}
    </Button>
  );
}

function matches(attempt: PendingAttempt, filters: AttemptFilters): boolean {
  return (
    (filters.endpointId === undefined ||
      attempt.endpointId === filters.endpointId) &&
    (filters.eventId === undefined || attempt.eventId === filters.eventId) &&
    (filters.status === undefined || attempt.status === filters.status)
  );
}
