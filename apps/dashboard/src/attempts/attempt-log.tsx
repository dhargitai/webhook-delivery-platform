import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import LinearProgress from '@mui/material/LinearProgress';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  type CSSProperties,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useEndpoints } from '../endpoints/endpoint-queries.js';
import { useRuntime } from '../runtime-context.js';
import { AttemptFiltersBar } from './attempt-filters.js';
import {
  type ReplayRequest,
  useAttempts,
  useReplay,
  useReplayPending,
} from './attempt-queries.js';
import { type AttemptSearch, filtersOf, isFiltered } from './attempt-search.js';
import { BulkReplayControl } from './bulk-replay-control.js';
import type { Attempt } from './attempts-api.js';
import { NewAttemptsPill } from './new-attempts-pill.js';
import {
  ReplayFeedback,
  type ReplayOutcome,
  replayOutcome,
} from './replay-feedback.js';

/**
 * Every row is this tall, so the list never measures one (jsdom could not,
 * and a row that grew on measuring would shift the rows below it while the
 * user scrolls). The error stays on one line for that reason.
 */
const ROW_HEIGHT = 96;

/** Rows rendered beyond each edge of the viewport, so a scroll shows no gap. */
const OVERSCAN = 5;

interface AttemptLogProps {
  /** The filters the address holds. */
  search: AttemptSearch;
}

/** The tenant's delivery attempts under the address's filters, newest first. */
export function AttemptLog({ search }: AttemptLogProps) {
  const filters = useMemo(() => filtersOf(search), [search]);
  const log = useAttempts(filters);
  const scrollRef = useRef<HTMLDivElement>(null);
  const endpointUrls = useEndpointUrls();
  const attempts = useMemo(
    () => log.data?.pages.flatMap((page) => page.attempts) ?? [],
    [log.data],
  );
  const [outcome, setOutcome] = useState<ReplayOutcome | null>(null);
  const replay = useReplay((error) => setOutcome(replayOutcome(error)));
  return (
    <Stack spacing={2}>
      <Typography variant="h5" component="h2">
        Delivery log
      </Typography>
      <AttemptFiltersBar search={search} />
      <BulkReplayControl search={search} />
      {search.event_id !== undefined && (
        <ReplayButton
          request={{ eventId: search.event_id }}
          onReplay={replay.mutate}
          label="Replay event"
        />
      )}
      {log.isSuccess && (
        <NewAttemptsPill
          filters={filters}
          loaded={attempts}
          onShown={() => {
            if (scrollRef.current !== null) scrollRef.current.scrollTop = 0;
          }}
        />
      )}
      {log.isPending ? (
        <LinearProgress aria-label="Loading the delivery log" />
      ) : log.isError ? (
        <Alert severity="error">
          Could not load the delivery log. Reload the page to try again.
        </Alert>
      ) : attempts.length === 0 ? (
        <Typography color="text.secondary">
          {isFiltered(search)
            ? 'No attempts match these filters'
            : 'No delivery attempts yet'}
        </Typography>
      ) : (
        <VirtualAttemptList
          scrollRef={scrollRef}
          attempts={attempts}
          endpointUrls={endpointUrls}
          hasNextPage={log.hasNextPage}
          isFetchingNextPage={log.isFetchingNextPage}
          fetchNextPage={log.fetchNextPage}
          onReplay={replay.mutate}
        />
      )}
      <ReplayFeedback outcome={outcome} onClose={() => setOutcome(null)} />
    </Stack>
  );
}

interface VirtualAttemptListProps {
  /** The scrolling element, which the pill scrolls to the top. */
  scrollRef: RefObject<HTMLDivElement | null>;
  attempts: Attempt[];
  endpointUrls: Map<string, string>;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => Promise<unknown>;
  onReplay: (request: ReplayRequest) => void;
}

/**
 * The loaded attempts, of which only the rows in view (and the overscan) are
 * in the DOM, so a history of any length scrolls as lightly as a short one.
 * One more row than there are attempts follows them: it says whether more is
 * loading or the log has ended, and its coming into view fetches the next page.
 */
function VirtualAttemptList({
  scrollRef,
  attempts,
  endpointUrls,
  hasNextPage,
  isFetchingNextPage,
  fetchNextPage,
  onReplay,
}: VirtualAttemptListProps) {
  const { fixedViewport } = useRuntime();
  const virtualizer = useVirtualizer({
    count: attempts.length + 1,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: OVERSCAN,
    ...(fixedViewport !== null && {
      initialRect: fixedViewport,
      observeElementRect: (_instance, onRect) => onRect(fixedViewport),
    }),
  });
  const items = virtualizer.getVirtualItems();
  const lastIndex = items.at(-1)?.index;

  // The end row is in view (or about to be): fetch what follows, once.
  useEffect(() => {
    if (
      lastIndex !== undefined &&
      lastIndex >= attempts.length &&
      hasNextPage &&
      !isFetchingNextPage
    ) {
      void fetchNextPage();
    }
  }, [
    lastIndex,
    attempts.length,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  ]);

  const placed = (start: number, size: number): CSSProperties => ({
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
    height: size,
    transform: `translateY(${start}px)`,
  });
  const endRow = items.find((item) => item.index === attempts.length);
  return (
    <Box
      ref={scrollRef}
      role="region"
      aria-label="Delivery log"
      // Focusable, so the log scrolls from the keyboard too.
      tabIndex={0}
      sx={{ height: '70vh', overflow: 'auto' }}
    >
      <div style={{ position: 'relative', height: virtualizer.getTotalSize() }}>
        <List aria-label="Delivery attempts" disablePadding>
          {items.map((item) => {
            const attempt = attempts[item.index];
            return (
              attempt !== undefined && (
                <AttemptRow
                  key={attempt.id}
                  attempt={attempt}
                  endpointUrl={endpointUrls.get(attempt.endpointId)}
                  style={placed(item.start, item.size)}
                  onReplay={onReplay}
                />
              )
            );
          })}
        </List>
        {endRow !== undefined && (
          <Typography
            role="status"
            color="text.secondary"
            style={placed(endRow.start, endRow.size)}
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {hasNextPage ? 'Loading more…' : 'End of the delivery log'}
          </Typography>
        )}
      </div>
    </Box>
  );
}

/**
 * Each endpoint's URL by id, to name an attempt's endpoint. Until the
 * endpoints load, or for one deleted since, the row shows the id instead.
 */
function useEndpointUrls(): Map<string, string> {
  const endpoints = useEndpoints();
  return useMemo(
    () => new Map(endpoints.data?.map((e) => [e.id, e.url]) ?? []),
    [endpoints.data],
  );
}

interface AttemptRowProps {
  attempt: Attempt;
  endpointUrl: string | undefined;
  style: CSSProperties;
  onReplay: (request: ReplayRequest) => void;
}

function AttemptRow({
  attempt,
  endpointUrl,
  style,
  onReplay,
}: AttemptRowProps) {
  return (
    <ListItem divider style={style} sx={{ overflow: 'hidden' }}>
      <Stack spacing={0.5} sx={{ width: '100%', minWidth: 0 }}>
        <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
          <Chip
            size="small"
            label={attempt.status}
            color={attempt.status === 'success' ? 'success' : 'error'}
          />
          {attempt.replayId !== null && (
            <Chip size="small" variant="outlined" label="Replay" />
          )}
          <Typography variant="body2">{attempt.ts.toLocaleString()}</Typography>
          <Typography variant="body2" noWrap sx={{ flexGrow: 1 }}>
            {endpointUrl ?? attempt.endpointId}
          </Typography>
          <Typography variant="body2">Attempt {attempt.attemptNo}</Typography>
          {attempt.httpStatus !== null && (
            <Typography variant="body2">HTTP {attempt.httpStatus}</Typography>
          )}
          <Typography variant="body2">{attempt.latencyMs} ms</Typography>
          {attempt.status === 'failure' && (
            <ReplayButton
              request={{
                eventId: attempt.eventId,
                endpointId: attempt.endpointId,
              }}
              onReplay={onReplay}
              label="Replay delivery"
            />
          )}
        </Stack>
        <Typography variant="caption" color="text.secondary" noWrap>
          Event {attempt.eventId}
        </Typography>
        {attempt.error !== null && (
          <Typography
            variant="body2"
            color="error"
            noWrap
            title={attempt.error}
          >
            {attempt.error}
          </Typography>
        )}
      </Stack>
    </ListItem>
  );
}

interface ReplayButtonProps {
  request: ReplayRequest;
  onReplay: (request: ReplayRequest) => void;
  label: string;
}

/**
 * Asks for one replay. A replay is not idempotent, so the button stays
 * disabled while its own replay is on its way, even across a row that
 * scrolled out of view and back.
 */
function ReplayButton({ request, onReplay, label }: ReplayButtonProps) {
  const pending = useReplayPending(request);
  return (
    <Button
      size="small"
      onClick={() => onReplay(request)}
      disabled={pending}
      sx={{ flexShrink: 0 }}
    >
      {label}
    </Button>
  );
}
