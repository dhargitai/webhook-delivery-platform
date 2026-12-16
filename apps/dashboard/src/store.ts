import { configureStore, createListenerMiddleware } from '@reduxjs/toolkit';
import { useDispatch, useSelector } from 'react-redux';
import {
  authSlice,
  type Session,
  signedIn,
  signedOut,
} from './auth/auth-slice.js';
import type { SessionStorage } from './auth/session-storage.js';

/**
 * The UI state. Server state (what the API returns) lives in TanStack Query's
 * cache instead. The session starts from what was stored, and every sign-in
 * and sign-out is written back.
 */
export function createStore(
  sessions: SessionStorage,
  session: Session | null,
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
  return configureStore({
    reducer: { auth: authSlice.reducer },
    preloadedState: { auth: { session } },
    middleware: (getDefault) => getDefault().prepend(persistence.middleware),
  });
}

export type AppStore = ReturnType<typeof createStore>;
export type RootState = ReturnType<AppStore['getState']>;
export type AppDispatch = AppStore['dispatch'];

export const useAppDispatch = useDispatch.withTypes<AppDispatch>();
export const useAppSelector = useSelector.withTypes<RootState>();
