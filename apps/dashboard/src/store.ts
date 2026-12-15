import { configureStore } from '@reduxjs/toolkit';

/**
 * The UI state. Server state (what the API returns) lives in TanStack Query's
 * cache instead; slices are added as screens need them.
 */
export function createStore() {
  return configureStore({ reducer: {} });
}

export type AppStore = ReturnType<typeof createStore>;
