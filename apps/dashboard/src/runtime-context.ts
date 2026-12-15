import { createContext, useContext } from 'react';
import type { DashboardConfig } from './config.js';
import type { ConnectLive } from './live/live-connection.js';

/** What the dashboard needs from its surroundings; tests pass fakes. */
export interface Runtime {
  config: DashboardConfig;
  fetch: typeof globalThis.fetch;
  connectLive: ConnectLive;
}

export const RuntimeContext = createContext<Runtime | null>(null);

/** The dashboard's runtime, for a component inside `Root`. */
export function useRuntime(): Runtime {
  const runtime = useContext(RuntimeContext);
  if (runtime === null) {
    throw new Error('useRuntime() is used outside Root');
  }
  return runtime;
}
