import net from 'node:net';

/**
 * A TCP proxy in front of a server, whose connections a test can cut: what a
 * broker restart or a network drop does to a client, without stopping the
 * server the other specs share.
 */
export interface TcpProxy {
  /** `target` with its host and port replaced by the proxy's. */
  url: string;
  /** Closes every proxied connection, as a broker restart or a network drop would. */
  dropConnections(): void;
  close(): Promise<void>;
}

export async function startTcpProxy(target: string): Promise<TcpProxy> {
  const upstream = new URL(target);
  const sockets = new Set<net.Socket>();
  const track = (socket: net.Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  };
  const server = net.createServer((client) => {
    const remote = net.connect(Number(upstream.port), upstream.hostname);
    track(client);
    track(remote);
    client.pipe(remote);
    remote.pipe(client);
    // One side failing ends the pair; the error itself is what the test causes.
    const drop = () => {
      client.destroy();
      remote.destroy();
    };
    client.on('error', drop);
    remote.on('error', drop);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('the proxy is not listening on a TCP port');
  }
  const url = new URL(target);
  url.hostname = '127.0.0.1';
  url.port = String(address.port);

  const dropConnections = () => {
    for (const socket of sockets) socket.destroy();
  };
  return {
    url: url.toString(),
    dropConnections,
    close: async () => {
      dropConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}
