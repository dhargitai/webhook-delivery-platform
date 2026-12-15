// @vitest-environment node
// A real Socket.IO server needs Node's HTTP server; the client wrapper needs
// nothing from the DOM.
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from 'socket.io';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
});
