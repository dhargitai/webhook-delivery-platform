/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

const PREFIX = '/architecture/';

/**
 * The file `url` names among the pages in `dir`, or null. Only a name listed
 * in the folder itself is served, compared before any decoding, so no form of
 * `..` reaches a file outside it. The folder itself means its index.
 */
export function architecturePagePath(dir: string, url: string): string | null {
  const path = url.split('?')[0] ?? '';
  if (!path.startsWith(PREFIX)) return null;
  const name = path.slice(PREFIX.length) || 'index.html';
  const pages = readdirSync(dir).filter((file) => file.endsWith('.html'));
  return pages.includes(name) ? join(dir, name) : null;
}

/**
 * Serves `docs/architecture/` at `/architecture/` in the dev server, as the
 * dashboard's image does in production, so the About page's links work
 * before anything is built.
 */
export function architecturePages(dir: string): Plugin {
  return {
    name: 'wdp-architecture-pages',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = architecturePagePath(dir, req.url ?? '');
        if (file === null) {
          next();
          return;
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(readFileSync(file));
      });
    },
  };
}
