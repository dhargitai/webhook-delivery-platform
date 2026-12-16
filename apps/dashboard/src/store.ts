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
import { liveSaga, type LiveSagaOptions } from './live/live-saga.js';
import { liveSlice } from './live/live-slice.js';

/**
 * The UI state. Server state (what the API returns) lives in TanStack Query's
 * cache instead. The session starts from what was stored, and every sign-in
 * and sign-out is written back. A saga holds the gateway connection open
 * while a session lasts.
 */
export function createStore(
  sessions: SessionStorage,
  session: Session | null,
  live: LiveSagaOptions,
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
  const sagas = createSagaMiddleware();
  const store = configureStore({
    reducer: { auth: authSlice.reducer, live: liveSlice.reducer },
    preloadedState: { auth: { session } },
    middleware: (getDefault) =>
      getDefault().prepend(persistence.middleware).concat(sagas),
  });
  sagas.run(liveSaga, live);
  return store;
}

export type AppStore = ReturnType<typeof createStore>;
export type RootState = ReturnType<AppStore['getState']>;
export type AppDispatch = AppStore['dispatch'];

export const useAppDispatch = useDispatch.withTypes<AppDispatch>();
export const useAppSelector = useSelector.withTypes<RootState>();
