import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { architecturePages } from './dev/architecture-pages.js';
import { visualizerPages } from './dev/visualizer-pages.js';

// The repository's diagram pages, which the About page links to.
const ARCHITECTURE_DIR = fileURLToPath(
  new URL('../../docs/architecture', import.meta.url),
);

// The visualizer's build, which the About page links to as well.
const VISUALIZER_DIR = fileURLToPath(
  new URL('../visualizer/dist', import.meta.url),
);

export default defineConfig(({ command, isPreview }) => ({
  // The folder of its domain it is served from. The dev server has a port of its
  // own, and is always at the root.
  base: command === 'build' || isPreview ? process.env.BASE_PATH || '/' : '/',
  plugins: [
    react(),
    architecturePages(ARCHITECTURE_DIR),
    visualizerPages(VISUALIZER_DIR),
  ],
  server: {
    // The port DASHBOARD_ORIGIN names, so the API and the gateway grant it
    // CORS; another port would be refused rather than silently moved to.
    port: 5173,
    strictPort: true,
  },
  test: {
    name: 'dashboard',
    environment: 'jsdom',
    include: ['src/**/*.spec.{ts,tsx}', 'dev/**/*.spec.ts'],
    setupFiles: ['src/test-setup.ts'],
    // A file's first MUI render (style injection, the Data Grid's layout) can
    // take several seconds on a loaded machine; a passing test waits no longer.
    testTimeout: 15_000,
  },
}));
