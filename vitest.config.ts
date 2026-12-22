import { defineConfig } from 'vitest/config';
import { workspaceAliases } from './vitest.aliases.js';

export default defineConfig({
  resolve: { alias: workspaceAliases },
  test: {
    globals: true,
    root: './',
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          include: ['apps/**/*.spec.ts', 'libs/**/*.spec.ts'],
          // Browser apps, each with a jsdom environment of its own.
          exclude: [
            'apps/dashboard/**',
            'apps/visualizer/**',
            '**/node_modules/**',
          ],
        },
      },
      // Their own vite.config.ts, with the React plugin and jsdom.
      'apps/dashboard',
      'apps/visualizer',
    ],
  },
});
