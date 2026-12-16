import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  server: {
    // The port DASHBOARD_ORIGIN names, so the API and the gateway grant it
    // CORS; another port would be refused rather than silently moved to.
    port: 5173,
    strictPort: true,
  },
  test: {
    name: 'dashboard',
    environment: 'jsdom',
    include: ['src/**/*.spec.{ts,tsx}'],
    setupFiles: ['src/test-setup.ts'],
    // A file's first MUI render (style injection, the Data Grid's layout) can
    // take several seconds on a loaded machine; a passing test waits no longer.
    testTimeout: 15_000,
  },
});
