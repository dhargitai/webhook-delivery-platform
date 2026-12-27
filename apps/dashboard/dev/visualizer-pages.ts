/// <reference types="node" />
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, sep } from 'node:path';
import type { Plugin } from 'vite';

const PREFIX = '/visualizer/';

/** What the visualizer's build has in it. */
const TYPES: Partial<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
};

export type VisualizerAnswer =
  | { kind: 'file'; path: string; type: string }
  | { kind: 'redirect'; to: string }
  | { kind: 'missing' };

/**
 * What to answer to `url` from the visualizer's build in `dir`, or null if the
 * address is not the visualizer's. The same rules as the dashboard's nginx.conf.
 * Only a file listed in the folder is served, compared before any decoding, so
 * no form of `..` reaches a file outside it.
 */
export function visualizerAnswer(
  dir: string,
  url: string,
): VisualizerAnswer | null {
  const [path = '', ...query] = url.split('?');
  if (/^\/visualize(r|\/)?$/.test(path)) {
    return { kind: 'redirect', to: [PREFIX, ...query].join('?') };
  }
  if (!path.startsWith(PREFIX)) return null;
  const name = path.slice(PREFIX.length) || 'index.html';
  const type = TYPES[extname(name)];
  if (type === undefined || !existsSync(dir)) return { kind: 'missing' };
  const files = readdirSync(dir, { recursive: true, encoding: 'utf8' });
  return files.some((file) => file.split(sep).join('/') === name)
    ? { kind: 'file', path: join(dir, name), type }
    : { kind: 'missing' };
}

/**
 * Serves the visualizer's build at `/visualizer/` in the dev server, as the
 * dashboard's image does in production, so the About page's link works and
 * nobody has to sign in for it. To work on the visualizer itself, run its own
 * dev server.
 */
export function visualizerPages(dir: string): Plugin {
  return {
    name: 'wdp-visualizer-pages',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const answer = visualizerAnswer(dir, req.url ?? '');
        switch (answer?.kind) {
          case undefined:
            next();
            return;
          case 'redirect':
            res.writeHead(302, { Location: answer.to }).end();
            return;
          case 'missing':
            res
              .writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
              .end(
                'Not in the visualizer. If it is not built yet: bun run --filter @wdp/visualizer build',
              );
            return;
          case 'file':
            res.setHeader('Content-Type', answer.type);
            res.end(readFileSync(answer.path));
        }
      });
    },
  };
}
