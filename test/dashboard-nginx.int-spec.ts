import { execFile } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const run = promisify(execFile);

/** The image the Dockerfile's dashboard stage builds on. */
const IMAGE = 'nginx:1.27-alpine';

/**
 * The dashboard's real nginx.conf, serving a stand-in of the static build.
 * nginx drops the server's `add_header`s in any location that sets its own,
 * so each kind of path is asked for.
 */
describe("the dashboard's nginx (integration)", () => {
  let container = '';
  let base = '';

  beforeAll(async () => {
    const html = mkdtempSync(join(tmpdir(), 'dashboard-nginx-'));
    // mkdtemp makes the folder for its owner alone (0700). nginx's workers run
    // as another user, so on Linux, where the bind mount keeps the mode, they
    // could not read it and every page would be 403.
    chmodSync(html, 0o755);
    writeFileSync(join(html, 'index.html'), '<div id="root"></div>');
    mkdirSync(join(html, 'assets'));
    writeFileSync(join(html, 'assets', 'main-abc123.js'), 'export {};');
    mkdirSync(join(html, 'architecture'));
    writeFileSync(join(html, 'architecture', 'index.html'), '<h1>pages</h1>');

    const conf = resolve('apps/dashboard/nginx.conf');
    const { stdout } = await run('docker', [
      'run',
      '--detach',
      '--rm',
      '--publish',
      '127.0.0.1::80',
      '--volume',
      `${conf}:/etc/nginx/conf.d/default.conf:ro`,
      '--volume',
      `${html}:/usr/share/nginx/html:ro`,
      IMAGE,
    ]);
    container = stdout.trim();
    const port = (await run('docker', ['port', container, '80/tcp'])).stdout
      .trim()
      .split('\n')[0];
    base = `http://${port}`;
    // Up once it answers.
    for (let i = 0; i < 50; i++) {
      if (
        await fetch(base).then(
          () => true,
          () => false,
        )
      )
        return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('nginx did not start');
  });

  afterAll(async () => {
    if (container !== '') await run('docker', ['stop', container]);
  });

  it.each([
    '/',
    '/about',
    '/index.html',
    '/assets/main-abc123.js',
    '/architecture/index.html',
  ])('asks crawlers not to index %s', async (path) => {
    const res = await fetch(`${base}${path}`);

    expect(res.status).toBe(200);
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('serves the architecture pages as pages, not as the app', async () => {
    const res = await fetch(`${base}/architecture/index.html`);

    expect(await res.text()).toBe('<h1>pages</h1>');
  });
});
