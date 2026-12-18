import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { HttpWorkerKiller } from './demo-api.js';

const TOKEN = 'a-chaos-token-of-at-least-32-characters';

/**
 * A worker as the kill route leaves it: after the kill, `/status` still
 * answers once (the dying process), then fails `downFor` times while the
 * container restarts, then answers again.
 */
function fakeWorker(downFor: number) {
  const seen: { kills: string[]; statusAfterKill: number[] } = {
    kills: [],
    statusAfterKill: [],
  };
  let killed = false;
  let statusCalls = 0;
  const server = createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/chaos/kills') {
      seen.kills.push(String(req.headers.authorization));
      killed = true;
      res.statusCode = 202;
      res.end();
      return;
    }
    if (req.url === '/status') {
      if (!killed) {
        res.end('{"status":"ok"}');
        return;
      }
      statusCalls += 1;
      const up = statusCalls === 1 || statusCalls > downFor + 1;
      seen.statusAfterKill.push(up ? 200 : 503);
      res.statusCode = up ? 200 : 503;
      res.end();
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  return { server, seen };
}

describe('HttpWorkerKiller', () => {
  let server: Server | undefined;

  afterEach(async () => {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    server = undefined;
  });

  async function listen(s: Server): Promise<string> {
    server = s;
    await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  }

  it('sends the token, then resolves only once the worker has gone down and come back', async () => {
    const worker = fakeWorker(2);
    const url = await listen(worker.server);
    const killer = new HttpWorkerKiller(url, TOKEN, { pollMs: 5 });

    await expect(killer.killAndRestart()).resolves.toBe(1);

    expect(worker.seen.kills).toEqual([`Bearer ${TOKEN}`]);
    // The dying process's answer is not taken for the restart.
    expect(worker.seen.statusAfterKill).toEqual([200, 503, 503, 200]);
  });

  it('fails when the worker refuses the kill', async () => {
    const url = await listen(
      createServer((_req, res) => {
        res.statusCode = 401;
        res.end();
      }),
    );
    const killer = new HttpWorkerKiller(url, 'wrong', { pollMs: 5 });

    await expect(killer.killAndRestart()).rejects.toThrow(/401/);
  });

  it('gives up when the worker does not come back in time', async () => {
    const worker = fakeWorker(Number.POSITIVE_INFINITY);
    const url = await listen(worker.server);
    const killer = new HttpWorkerKiller(url, TOKEN, {
      pollMs: 5,
      timeoutMs: 100,
    });

    await expect(killer.killAndRestart()).rejects.toThrow(
      /did not go down and come back/,
    );
  });
});
