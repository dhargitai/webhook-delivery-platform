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
 * The stand-in build: an app shell with a head, an asset, a diagram page, and the
 * visualizer with an asset of its own.
 */
function standInSite(): string {
  const html = mkdtempSync(join(tmpdir(), 'dashboard-nginx-'));
  // mkdtemp makes the folder for its owner alone (0700). nginx's workers run
  // as another user, so on Linux, where the bind mount keeps the mode, they
  // could not read it and every page would be 403.
  chmodSync(html, 0o755);
  writeFileSync(join(html, 'index.html'), SHELL);
  mkdirSync(join(html, 'assets'));
  writeFileSync(join(html, 'assets', 'main-abc123.js'), 'export {};');
  mkdirSync(join(html, 'architecture'));
  writeFileSync(
    join(html, 'architecture', 'index.html'),
    '<html><head></head><body><h1>pages</h1></body></html>',
  );
  mkdirSync(join(html, 'visualizer', 'assets'), { recursive: true });
  writeFileSync(join(html, 'visualizer', 'index.html'), VISUALIZER);
  writeFileSync(join(html, 'visualizer', 'preview.jpg'), 'a picture');
  writeFileSync(
    join(html, 'visualizer', 'assets', 'stage-abc123.js'),
    'export {};',
  );
  return html;
}

const SHELL =
  '<html><head><title>WDP</title></head><body><div id="root"></div></body></html>';

const VISUALIZER =
  '<html><head><title>Webhook Visualizer</title></head><body></body></html>';

/**
 * `docker run` arguments for the dashboard's real nginx.conf and Clarity
 * script, as the image installs them, over the stand-in build.
 */
function nginxArgs(html: string, env: Record<string, string> = {}): string[] {
  return [
    'run',
    '--rm',
    ...Object.entries(env).flatMap(([key, value]) => [
      '--env',
      `${key}=${value}`,
    ]),
    '--volume',
    `${resolve('apps/dashboard/nginx.conf')}:/etc/nginx/conf.d/default.conf:ro`,
    '--volume',
    `${resolve('apps/dashboard/clarity.sh')}:/docker-entrypoint.d/40-clarity.sh:ro`,
    '--volume',
    `${html}:/usr/share/nginx/html:ro`,
  ];
}

/** Starts nginx in the background; answers its id and base URL once it serves. */
async function startNginx(
  env: Record<string, string> = {},
): Promise<{ container: string; base: string }> {
  const [first, ...rest] = nginxArgs(standInSite(), env);
  const { stdout } = await run('docker', [
    first ?? 'run',
    '--detach',
    '--publish',
    '127.0.0.1::80',
    ...rest,
    IMAGE,
  ]);
  const container = stdout.trim();
  const port = (await run('docker', ['port', container, '80/tcp'])).stdout
    .trim()
    .split('\n')[0];
  const base = `http://${port}`;
  // Up once it answers.
  for (let i = 0; i < 50; i++) {
    if (
      await fetch(base).then(
        () => true,
        () => false,
      )
    )
      return { container, base };
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('nginx did not start');
}

/**
 * The dashboard's real nginx.conf, serving a stand-in of the static build.
 * nginx drops the server's `add_header`s in any location that sets its own,
 * so each kind of path is asked for.
 */
describe("the dashboard's nginx (integration)", () => {
  let container = '';
  let base = '';

  beforeAll(async () => {
    ({ container, base } = await startNginx());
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

  it.each([
    ['/visualizer/', 'no-cache'],
    ['/visualizer/preview.jpg', 'no-cache'],
    [
      '/visualizer/assets/stage-abc123.js',
      'public, max-age=31536000, immutable',
    ],
  ])('lets crawlers have %s, which is public', async (path, caching) => {
    const res = await fetch(`${base}${path}`);

    expect(res.status).toBe(200);
    expect(res.headers.get('x-robots-tag')).toBeNull();
    expect(res.headers.get('cache-control')).toBe(caching);
  });

  it('serves the visualizer', async () => {
    const page = await fetch(`${base}/visualizer/`);

    expect(await page.text()).toBe(VISUALIZER);
  });

  it.each(['/visualizer', '/visualize', '/visualize/'])(
    'leads %s to the visualizer, not to the sign-in form',
    async (path) => {
      const res = await fetch(`${base}${path}?intro=0`, { redirect: 'manual' });

      expect(res.status).toBe(301);
      const location = res.headers.get('location') ?? '';
      // As a browser reads it: from the public address, which nginx never sees.
      // The proxy takes the folder off before it passes a request on.
      for (const site of [
        'https://example.com',
        'https://example.com/webhook-platform',
      ]) {
        expect(new URL(location, `${site}${path}`).href).toBe(
          `${site}/visualizer/?intro=0`,
        );
      }
    },
  );

  it.each(['/visualizer/nothing', '/visualizer/assets/old-build.js'])(
    'says that %s does not exist, rather than showing the dashboard',
    async (path) => {
      expect((await fetch(`${base}${path}`)).status).toBe(404);
    },
  );

  it('serves the architecture pages as pages, not as the app', async () => {
    const res = await fetch(`${base}/architecture/index.html`);

    expect(await res.text()).toContain('<h1>pages</h1>');
  });

  it('serves the app shell untouched when no Clarity project is set', async () => {
    const res = await fetch(`${base}/index.html`);

    expect(await res.text()).toBe(SHELL);
  });
});

describe("the dashboard's nginx with a Clarity project (integration)", () => {
  let container = '';
  let base = '';

  beforeAll(async () => {
    ({ container, base } = await startNginx({ CLARITY_PROJECT_ID: 'abc123' }));
  });

  afterAll(async () => {
    if (container !== '') await run('docker', ['stop', container]);
  });

  it.each(['/', '/about', '/demo', '/index.html'])(
    "adds the project's Clarity tag to the head of %s",
    async (path) => {
      const body = await (await fetch(`${base}${path}`)).text();

      const head = body.slice(0, body.indexOf('</head>'));
      expect(head).toContain('"https://www.clarity.ms/tag/"+i');
      expect(head).toContain('"clarity","script","abc123")');
      expect(body).toContain('<div id="root"></div>');
    },
  );

  it.each(['/architecture/index.html', '/visualizer/'])(
    'leaves %s without the tag',
    async (path) => {
      const body = await (await fetch(`${base}${path}`)).text();

      expect(body).not.toContain('clarity');
    },
  );
});

describe("the dashboard's nginx with an invalid Clarity project (integration)", () => {
  it('refuses to start rather than write the value into its config', async () => {
    const [first, ...rest] = nginxArgs(standInSite(), {
      CLARITY_PROJECT_ID: `x';alert(1)`,
    });
    // Not --rm, so the exit code can still be read once it has stopped.
    const args = [
      first ?? 'run',
      '--detach',
      ...rest.filter((a) => a !== '--rm'),
    ];
    const container = (await run('docker', [...args, IMAGE])).stdout.trim();
    try {
      // `docker wait` prints the exit code once the container stops; a
      // container that keeps serving makes it time out and the test fail.
      const { stdout } = await run('docker', ['wait', container], {
        timeout: 15_000,
      });

      expect(stdout.trim()).toBe('1');
    } finally {
      await run('docker', ['rm', '--force', container]);
    }
  });
});
