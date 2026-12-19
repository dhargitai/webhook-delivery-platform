// @vitest-environment node
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { architecturePagePath } from './architecture-pages.js';

/** A folder like docs/architecture, with a secret next to it. */
function pages() {
  const root = mkdtempSync(join(tmpdir(), 'architecture-pages-'));
  const dir = join(root, 'architecture');
  mkdirSync(dir);
  writeFileSync(join(dir, 'index.html'), '<h1>index</h1>');
  writeFileSync(join(dir, 'event-path.html'), '<h1>event path</h1>');
  writeFileSync(join(root, '.env'), 'SECRET=1');
  return dir;
}

describe('the architecture pages in the dev server', () => {
  it('serves a page of the folder by its name', () => {
    const dir = pages();

    expect(architecturePagePath(dir, '/architecture/event-path.html')).toBe(
      join(dir, 'event-path.html'),
    );
  });

  it('serves the index for the folder itself', () => {
    const dir = pages();

    expect(architecturePagePath(dir, '/architecture/')).toBe(
      join(dir, 'index.html'),
    );
  });

  it('ignores a query string, as a link with a deep link would have', () => {
    const dir = pages();

    expect(architecturePagePath(dir, '/architecture/index.html?view=x')).toBe(
      join(dir, 'index.html'),
    );
  });

  it.each([
    '/architecture/missing.html',
    '/architecture/../.env',
    '/architecture/%2e%2e/.env',
    '/architecture/..%2f.env',
    '/src/main.tsx',
  ])('leaves %s alone', (url) => {
    expect(architecturePagePath(pages(), url)).toBeNull();
  });
});
