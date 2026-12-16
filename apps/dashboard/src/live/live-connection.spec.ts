// @vitest-environment node
// A real Socket.IO server needs Node's HTTP server; the client wrapper needs
// nothing from the DOM.
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from 'socket.io';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Attempt } from '../attempts/attempts-api.js';
import {
  connectLive,
  type LiveEvent,
  type LiveSocket,
} from './live-connection.js';

describe('connectLive, against a real Socket.IO server', () => {
  let http: HttpServer;
  let io: Server;
  let url: string;
  const sockets: LiveSocket[] = [];

  beforeEach(async () => {
    http = createServer();
    io = new Server(http);
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.close();
    await io.close();
  });

  const open = (token: string) => {
    const socket = connectLive(url, token);
    sockets.push(socket);
    return socket;
  };

  const next = (socket: LiveSocket, event: LiveEvent) =>
    new Promise<void>((resolve) => socket.on(event, resolve));

  it('sends the token in the handshake auth, where the gateway reads it', async () => {
    const seen = new Promise<{ auth: unknown; query: unknown }>((resolve) =>
      io.on('connection', (socket) =>
        resolve({
          auth: socket.handshake.auth,
          query: socket.handshake.query,
        }),
      ),
    );

    const socket = open('the-token');
    await next(socket, 'connect');

    const { auth, query } = await seen;
    expect(auth).toEqual({ token: 'the-token' });
    expect(query).not.toHaveProperty('token');
  });

  it('reports a refused handshake as an error the client does not retry', async () => {
    io.use((_socket, done) => done(new Error('unauthorized')));

    const socket = open('a-bad-token');
    await next(socket, 'connect_error');

    expect(socket.active).toBe(false);
  });

  it('is active while it keeps a connection, and closes it on request', async () => {
    const left = new Promise<void>((resolve) =>
      io.on('connection', (socket) => socket.on('disconnect', () => resolve())),
    );
    const socket = open('the-token');
    await next(socket, 'connect');
    expect(socket.active).toBe(true);

    socket.close();

    await left;
    expect(socket.active).toBe(false);
  });

  describe('attempt batches from the gateway', () => {
    const wireAttempt = {
      id: '665f1c2e9b1d4a0012345678',
      endpoint_id: '0195a1b2-0000-7000-8000-000000000001',
      event_id: '0195a1b2-0000-7000-8000-0000000000e1',
      delivery_id: 'del-1',
      attempt_no: 2,
      ts: '2026-12-16T10:00:00.000Z',
      status: 'failure',
      http_status: 503,
      latency_ms: 42,
      response_snippet: 'busy',
      error: 'http_error: HTTP 503',
      replay_id: null,
    };

    /**
     * Opens a socket, has the server emit `batches` to it, and returns what
     * the listener received. An empty batch goes last as a marker: messages
     * arrive in order, so once it is in, every batch before it is too.
     */
    const receive = async (...batches: unknown[]) => {
      io.on('connection', (socket) => {
        for (const batch of [...batches, []]) socket.emit('attempts', batch);
      });
      const socket = open('the-token');
      const received: Attempt[][] = [];
      socket.onAttempts((attempts) => received.push(attempts));
      await vi.waitFor(() => expect(received.at(-1)).toEqual([]));
      return received.slice(0, -1);
    };

    it('hands each batch on in camelCase, with ts as a Date', async () => {
      const received = await receive([wireAttempt]);

      expect(received).toEqual([
        [
          {
            id: wireAttempt.id,
            endpointId: wireAttempt.endpoint_id,
            eventId: wireAttempt.event_id,
            deliveryId: 'del-1',
            attemptNo: 2,
            ts: new Date('2026-12-16T10:00:00.000Z'),
            status: 'failure',
            httpStatus: 503,
            latencyMs: 42,
            responseSnippet: 'busy',
            error: 'http_error: HTTP 503',
            replayId: null,
          },
        ],
      ]);
    });

    it('drops a malformed batch with a warning and keeps the next one', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const received = await receive(
          [{ ...wireAttempt, ts: 'yesterday' }],
          [wireAttempt],
        );

        expect(received.map((batch) => batch.map((a) => a.id))).toEqual([
          [wireAttempt.id],
        ]);
        expect(warn).toHaveBeenCalledOnce();
      } finally {
        warn.mockRestore();
      }
    });
  });
});
