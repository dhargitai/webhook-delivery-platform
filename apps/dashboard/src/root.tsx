import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { Provider } from 'react-redux';
import { App } from './app.js';
import type { DashboardConfig } from './config.js';
import { ConfigContext } from './config-context.js';
import { createStore } from './store.js';

interface RootProps {
  config: DashboardConfig;
}

/**
 * The app inside its providers: its settings, the Redux store (UI state) and
 * the TanStack Query client (server state). The store and the client are
 * created once per mount, so a test gets fresh ones.
 */
export function Root({ config }: RootProps) {
  const [store] = useState(createStore);
  const [queryClient] = useState(() => new QueryClient());
  return (
    <ConfigContext value={config}>
      <Provider store={store}>
        <QueryClientProvider client={queryClient}>
          <App />
        </QueryClientProvider>
      </Provider>
    </ConfigContext>
  );
}
