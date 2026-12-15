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
          // A browser app, with a jsdom environment of its own.
          exclude: ['apps/dashboard/**', '**/node_modules/**'],
        },
      },
      // Its own vite.config.ts, with the React plugin and jsdom.
      'apps/dashboard',
    ],
  },
});
