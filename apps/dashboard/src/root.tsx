import CssBaseline from '@mui/material/CssBaseline';
import { createTheme, ThemeProvider } from '@mui/material/styles';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createBrowserHistory,
  type RouterHistory,
} from '@tanstack/react-router';
import { useState } from 'react';
import { Provider } from 'react-redux';
import { App } from './app.js';
import { SessionStorage } from './auth/session-storage.js';
import type { DashboardConfig } from './config.js';
import {
  type ConnectLive,
  connectLive as socketIo,
} from './live/live-connection.js';
import { createAppRouter } from './router.js';
import { RuntimeContext, type ViewportSize } from './runtime-context.js';
import { createStore } from './store.js';

interface RootProps {
  config: DashboardConfig;
  /** Defaults to the one Vite built the dashboard for. */
  basePath?: string;
  /** Defaults to the browser's; tests pass a fake. */
  fetch?: typeof globalThis.fetch;
  /** Defaults to Socket.IO's client; tests pass a fake. */
  connectLive?: ConnectLive;
  /** Defaults to the browser's address bar; tests pass a memory history. */
  history?: RouterHistory;
  /** Tests turn it off: jsdom has no layout, so no row would be in view. */
  virtualizeGrids?: boolean;
  /** Tests give one: jsdom has no layout to measure. */
  fixedViewport?: ViewportSize | null;
  /** Defaults to one with TanStack Query's defaults; tests turn retries off. */
  queryClient?: QueryClient;
}

const theme = createTheme();

/**
 * The app inside its providers: its runtime, the Redux store (UI state), the
 * TanStack Query client (server state), the router and the MUI theme. Each is
 * created once per mount, the store with the session sessionStorage still
 * holds.
 */
export function Root({
  config,
  basePath = import.meta.env.BASE_URL,
  fetch = browserFetch,
  connectLive = socketIo,
  history,
  virtualizeGrids = true,
  fixedViewport = null,
  queryClient: givenQueryClient,
}: RootProps) {
  const [runtime] = useState(() => ({
    config,
    basePath,
    fetch,
    connectLive,
    virtualizeGrids,
    fixedViewport,
  }));
  const [queryClient] = useState(() => givenQueryClient ?? new QueryClient());
  const [store] = useState(() => {
    const sessions = new SessionStorage(window.sessionStorage);
    // What one user's session loaded must never show in the next one's, even
    // for the moment their own requests take: the next user on this tab may
    // belong to another tenant.
    return createStore(
      sessions,
      sessions.load(Date.now()),
      {
        live: { connectLive, gatewayUrl: config.gatewayUrl },
        api: { fetch, apiUrl: config.apiUrl },
      },
      () => queryClient.clear(),
    );
  });
  const [router] = useState(() =>
    createAppRouter(history ?? createBrowserHistory(), basePath),
  );
  return (
    <RuntimeContext value={runtime}>
      <Provider store={store}>
        <QueryClientProvider client={queryClient}>
          <ThemeProvider theme={theme}>
            <CssBaseline />
            <App router={router} />
          </ThemeProvider>
        </QueryClientProvider>
      </Provider>
    </RuntimeContext>
  );
}

// window.fetch throws "Illegal invocation" when called detached from window.
const browserFetch: typeof globalThis.fetch = (input, init) =>
  window.fetch(input, init);
