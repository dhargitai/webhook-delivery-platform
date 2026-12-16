import {
  call,
  delay,
  put,
  race,
  select,
  take,
  takeLeading,
} from 'redux-saga/effects';
import {
  type ApiClient,
  ApiError,
  createApiClient,
} from '../api/api-client.js';
import { signedOut } from '../auth/auth-slice.js';
import { type AttemptPage, listAttempts } from './attempts-api.js';
import {
  type BulkReplayScope,
  bulkReplayCancelled,
  bulkReplayFailed,
  bulkReplayFinished,
  bulkReplayProgressed,
  bulkReplayRequested,
  MAX_BULK_REPLAYS,
} from './bulk-replay-slice.js';
import { replayEvent } from './replays-api.js';

export interface BulkReplaySagaOptions {
  fetch: typeof globalThis.fetch;
  apiUrl: string;
  /** How a rate limit is waited out; redux-saga's `delay` unless a test gives its own. */
  wait?: (ms: number) => Promise<void>;
}

/** The most the API gives per page, so the walk takes as few requests as it can. */
const PAGE_SIZE = 200;

/** The wait after a 429 that names none. */
const DEFAULT_RETRY_AFTER_MS = 1000;

/**
 * Runs one bulk replay at a time: a request while one runs is ignored. The
 * run races the user's cancel and sign-out; losing the race cancels the walk
 * where it waits, so no replay follows. One already sent is let finish.
 */
export function* bulkReplaySaga(options: BulkReplaySagaOptions) {
  yield takeLeading(
    bulkReplayRequested,
    function* run(action: ReturnType<typeof bulkReplayRequested>) {
      const token: string | undefined = yield select(
        (state: { auth: { session: { token: string } | null } }) =>
          state.auth.session?.token,
      );
      if (token === undefined) return;
      yield race({
        walk: call(walk, options, token, action.payload),
        cancelled: take(bulkReplayCancelled),
        signedOut: take(signedOut),
      });
    },
  );
}

/**
 * Pages through the log under `scope`, newest first, with every status. The
 * first attempt met for a delivery is its latest, a replay's included, since
 * a replay keeps its delivery's id; the delivery is replayed only if that
 * attempt failed, so one that later succeeded is left alone.
 */
function* walk(
  { fetch, apiUrl, wait }: BulkReplaySagaOptions,
  token: string,
  scope: BulkReplayScope,
) {
  // A 401 is caught below and ends the session there, where `put` works.
  const client = createApiClient({
    fetch,
    apiUrl,
    token,
    onUnauthorized: () => {},
  });
  const seen = new Set<string>();
  let replayed = 0;
  let cursor: string | undefined;
  try {
    do {
      const page: AttemptPage = yield call(listAttempts, client, {
        filters: { endpointId: scope.endpointId, eventId: scope.eventId },
        cursor,
        limit: PAGE_SIZE,
      });
      for (const attempt of page.attempts) {
        if (seen.has(attempt.deliveryId)) continue;
        seen.add(attempt.deliveryId);
        if (attempt.status !== 'failure') continue;
        if (replayed === MAX_BULK_REPLAYS) {
          yield put(bulkReplayFinished({ capped: true }));
          return;
        }
        yield call(
          replayOne,
          client,
          attempt.eventId,
          attempt.endpointId,
          wait,
        );
        replayed += 1;
        yield put(bulkReplayProgressed());
      }
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
    yield put(bulkReplayFinished({ capped: false }));
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      yield put(signedOut());
      return;
    }
    yield put(bulkReplayFailed(failureMessage(error)));
  }
}

/** One delivery's replay, sent again after each rate limit for as long as the API asks. */
function* replayOne(
  client: ApiClient,
  eventId: string,
  endpointId: string,
  wait: BulkReplaySagaOptions['wait'],
) {
  while (true) {
    try {
      yield call(replayEvent, client, eventId, endpointId);
      return;
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 429) throw error;
      const ms =
        error.retryAfterSeconds === undefined
          ? DEFAULT_RETRY_AFTER_MS
          : error.retryAfterSeconds * 1000;
      yield wait === undefined ? delay(ms) : call(wait, ms);
    }
  }
}

function failureMessage(error: unknown): string {
  if (error instanceof ApiError) return error.detail ?? error.title;
  return 'The bulk replay stopped on an unexpected error';
}
