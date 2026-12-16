import { configureStore, createListenerMiddleware } from '@reduxjs/toolkit';
import { useDispatch, useSelector } from 'react-redux';
import createSagaMiddleware from 'redux-saga';
import {
  authSlice,
  type Session,
  signedIn,
  signedOut,
} from './auth/auth-slice.js';
import type { SessionStorage } from './auth/session-storage.js';
import {
  bulkReplaySaga,
  type BulkReplaySagaOptions,
} from './attempts/bulk-replay-saga.js';
import { bulkReplaySlice } from './attempts/bulk-replay-slice.js';
import { liveSaga, type LiveSagaOptions } from './live/live-saga.js';
import { liveSlice } from './live/live-slice.js';

/** What the store's sagas reach: the gateway, and the API for bulk replays. */
export interface SagaOptions {
  live: LiveSagaOptions;
  api: BulkReplaySagaOptions;
}

/**
 * The UI state. Server state (what the API returns) lives in TanStack Query's
 * cache instead. The session starts from what was stored, and every sign-in
 * and sign-out is written back. One saga holds the gateway connection open
 * while a session lasts; another runs bulk replays.
 */
export function createStore(
  sessions: SessionStorage,
  session: Session | null,
  sagas: SagaOptions,
  /** Called after every sign-out, to drop what the user's session loaded. */
  onSignedOut: () => void = () => {},
) {
  const persistence = createListenerMiddleware();
  persistence.startListening({
    actionCreator: signedIn,
    effect: (action) => {
      sessions.save(action.payload);
    },
  });
  persistence.startListening({
    actionCreator: signedOut,
    effect: () => {
      sessions.clear();
      onSignedOut();
    },
  });
  const saga = createSagaMiddleware();
  const store = configureStore({
    reducer: {
      auth: authSlice.reducer,
      live: liveSlice.reducer,
      bulkReplay: bulkReplaySlice.reducer,
    },
    preloadedState: { auth: { session } },
    middleware: (getDefault) =>
      getDefault().prepend(persistence.middleware).concat(saga),
  });
  saga.run(liveSaga, sagas.live);
  saga.run(bulkReplaySaga, sagas.api);
  return store;
}

export type AppStore = ReturnType<typeof createStore>;
export type RootState = ReturnType<AppStore['getState']>;
export type AppDispatch = AppStore['dispatch'];

export const useAppDispatch = useDispatch.withTypes<AppDispatch>();
export const useAppSelector = useSelector.withTypes<RootState>();
