import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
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
});
