import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const RETRY_POLICY_SOURCE = fileURLToPath(
  new URL('../../libs/core/src/retry-policy.ts', import.meta.url),
);

// The folder of its domain that the dashboard is served from.
const BASE_PATH = (process.env.BASE_PATH ?? '').replace(/\/*$/, '/');

export default defineConfig(({ command, isPreview }) => ({
  // Where the dashboard's nginx serves it. The dev server has a port of its own.
  base: command === 'build' || isPreview ? `${BASE_PATH}visualizer/` : '/',
  plugins: [react()],
  resolve: {
    // The dev server and the tests read the platform's retry policy from its
    // source, so neither needs @wdp/core built first. A build goes through
    // the package's export to its dist, as every other app's does.
    alias:
      command === 'serve'
        ? [
            {
              find: '@wdp/core/retry-policy',
              replacement: RETRY_POLICY_SOURCE,
            },
          ]
        : [],
  },
  server: {
    // Next to the dashboard's 5173, so both dev servers can run at once.
    port: 5174,
    strictPort: true,
  },
  test: {
    name: 'visualizer',
    environment: 'jsdom',
    include: ['src/**/*.spec.{ts,tsx}'],
  },
}));
