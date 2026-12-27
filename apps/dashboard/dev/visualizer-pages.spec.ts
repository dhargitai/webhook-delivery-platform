// @vitest-environment node
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { visualizerAnswer } from './visualizer-pages.js';

/** A folder like the visualizer's dist, with a secret next to it. */
function build() {
  const root = mkdtempSync(join(tmpdir(), 'visualizer-pages-'));
  const dir = join(root, 'dist');
  mkdirSync(join(dir, 'assets'), { recursive: true });
  writeFileSync(join(dir, 'index.html'), '<title>Webhook Visualizer</title>');
  writeFileSync(join(dir, 'assets', 'stage-abc123.js'), 'export {};');
  writeFileSync(join(root, '.env'), 'SECRET=1');
  return dir;
}

describe('the visualizer in the dev server', () => {
  it.each([
    ['/visualizer/', 'index.html', 'text/html; charset=utf-8'],
    ['/visualizer/?intro=0', 'index.html', 'text/html; charset=utf-8'],
    [
      '/visualizer/assets/stage-abc123.js',
      join('assets', 'stage-abc123.js'),
      'text/javascript; charset=utf-8',
    ],
  ])('serves %s, with its type', (url, file, type) => {
    const dir = build();

    expect(visualizerAnswer(dir, url)).toEqual({
      kind: 'file',
      path: join(dir, file),
      type,
    });
  });

  it.each(['/visualizer', '/visualize', '/visualize/'])(
    'leads %s to the page, with its query string',
    (path) => {
      expect(visualizerAnswer(build(), `${path}?intro=0`)).toEqual({
        kind: 'redirect',
        to: '/visualizer/?intro=0',
      });
    },
  );

  it.each([
    '/visualizer/nothing',
    '/visualizer/../.env',
    '/visualizer/%2e%2e/.env',
    '/visualizer/assets',
  ])('has nothing at %s, rather than the dashboard', (url) => {
    expect(visualizerAnswer(build(), url)).toEqual({ kind: 'missing' });
  });

  it('has nothing to serve before the visualizer is built', () => {
    const dir = join(build(), 'not-built');

    expect(visualizerAnswer(dir, '/visualizer/')).toEqual({ kind: 'missing' });
  });

  it.each(['/about', '/visualizers', '/src/main.tsx'])(
    'leaves %s to the dashboard',
    (url) => {
      expect(visualizerAnswer(build(), url)).toBeNull();
    },
  );
});
