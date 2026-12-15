import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { Provider } from 'react-redux';
import { App } from './app.js';
import { SessionStorage } from './auth/session-storage.js';
import type { DashboardConfig } from './config.js';
import {
  type ConnectLive,
  connectLive as socketIo,
} from './live/live-connection.js';
import { RuntimeContext } from './runtime-context.js';
import { createStore } from './store.js';

interface RootProps {
  config: DashboardConfig;
  /** Defaults to the browser's; tests pass a fake. */
  fetch?: typeof globalThis.fetch;
  /** Defaults to Socket.IO's client; tests pass a fake. */
  connectLive?: ConnectLive;
}

/**
 * The app inside its providers: its runtime, the Redux store (UI state) and
 * the TanStack Query client (server state). The store and the client are
 * created once per mount, the store with the session sessionStorage still
 * holds.
 */
export function Root({
  config,
  fetch = browserFetch,
  connectLive = socketIo,
}: RootProps) {
  const [runtime] = useState(() => ({ config, fetch, connectLive }));
  const [store] = useState(() => {
    const sessions = new SessionStorage(window.sessionStorage);
    return createStore(sessions, sessions.load(Date.now()));
  });
  const [queryClient] = useState(() => new QueryClient());
  return (
    <RuntimeContext value={runtime}>
      <Provider store={store}>
        <QueryClientProvider client={queryClient}>
          <App />
        </QueryClientProvider>
      </Provider>
    </RuntimeContext>
  );
}

// window.fetch throws "Illegal invocation" when called detached from window.
const browserFetch: typeof globalThis.fetch = (input, init) =>
  window.fetch(input, init);
