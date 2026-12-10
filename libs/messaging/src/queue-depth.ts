import type { Channel } from 'amqplib';
import type { BrokerConnection } from './connection.js';

/**
 * How many ready messages each queue holds, by name. A queue that does not
 * exist (yet: another service may declare it) is left out rather than failing
 * the read; any other error, such as a lost connection, rejects.
 */
export async function readQueueDepths(
  connection: BrokerConnection,
  queues: readonly string[],
): Promise<Map<string, number>> {
  const depths = new Map<string, number>();
  let probe = await openProbe(connection);
  try {
    for (const queue of queues) {
      try {
        const { messageCount } = await probe.channel.checkQueue(queue);
        depths.set(queue, messageCount);
      } catch (error) {
        if (!isNotFound(error)) throw error;
        // The broker closes a channel on a 404, so the rest need a new one.
        probe = await openProbe(connection);
      }
    }
  } finally {
    // Closing a channel the broker already closed would throw.
    if (!probe.closed()) await probe.channel.close();
  }
  return depths;
}

async function openProbe(connection: BrokerConnection) {
  const channel: Channel = await connection.createChannel();
  let closed = false;
  channel.on('close', () => {
    closed = true;
  });
  return { channel, closed: () => closed };
}

/** amqplib's channel error for a missing queue carries the AMQP reply code. */
function isNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 404
  );
}
