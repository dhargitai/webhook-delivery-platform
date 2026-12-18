import { afterEach, describe, expect, inject, it } from 'vitest';
import { BrokerConnection } from './connection.js';
import { eventually } from './testing/helpers.js';
import { startTcpProxy, type TcpProxy } from './testing/tcp-proxy.js';

describe('BrokerConnection (real RabbitMQ)', () => {
  let proxy: TcpProxy | undefined;

  afterEach(async () => {
    await proxy?.close();
    proxy = undefined;
  });

  it('reports a connection it did not close itself, once', async () => {
    proxy = await startTcpProxy(inject('rabbitUrl'));
    const lost: (Error | undefined)[] = [];
    await BrokerConnection.connect(
      proxy.url,
      () => undefined,
      (error) => lost.push(error),
    );

    proxy.dropConnections();

    await eventually(() => expect(lost).toHaveLength(1));
    // Nothing more arrives for the same loss.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(lost).toHaveLength(1);
  });

  it('does not report its own close, as at shutdown', async () => {
    proxy = await startTcpProxy(inject('rabbitUrl'));
    const lost: (Error | undefined)[] = [];
    const conn = await BrokerConnection.connect(
      proxy.url,
      () => undefined,
      (error) => lost.push(error),
    );

    await conn.close();

    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(lost).toEqual([]);
  });
});
