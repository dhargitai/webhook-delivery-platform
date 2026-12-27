import { createContext, useContext } from 'react';
import type { DashboardConfig } from './config.js';
import type { ConnectLive } from './live/live-connection.js';

/** What the dashboard needs from its surroundings; tests pass fakes. */
export interface Runtime {
  config: DashboardConfig;
  /** The folder the dashboard is served from, with a slash at both ends. */
  basePath: string;
  fetch: typeof globalThis.fetch;
  connectLive: ConnectLive;
  /**
   * Whether data grids render only the rows in view. Off in tests only:
   * jsdom has no layout, so a virtualized grid would render no rows at all.
   */
  virtualizeGrids: boolean;
  /**
   * The size virtualized lists take their viewport to be. Null in the
   * browser, where they measure it; tests give one, since jsdom has no
   * layout and every element measures 0 by 0.
   */
  fixedViewport: ViewportSize | null;
}

export interface ViewportSize {
  width: number;
  height: number;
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
