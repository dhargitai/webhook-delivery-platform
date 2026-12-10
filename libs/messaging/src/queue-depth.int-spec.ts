import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { ConfirmPublisher } from './confirm-publisher.js';
import { BrokerConnection } from './connection.js';
import { EVENT_PUBLISHED_ROUTING_KEY, type TopologyNames } from './names.js';
import { readQueueDepths } from './queue-depth.js';
import { testingNamespace } from './testing/helpers.js';
import { declareTopology } from './topology.js';

describe('readQueueDepths (real RabbitMQ)', () => {
  let conn: BrokerConnection;
  let names: TopologyNames;

  beforeAll(async () => {
    // The 404 of a missing queue also reaches the channel's error handler.
    conn = await BrokerConnection.connect(inject('rabbitUrl'), () => undefined);
    const setup = await conn.createChannel();
    names = await declareTopology(setup, {
      laneCount: 1,
      namespace: testingNamespace(),
    });
    await setup.close();
    const publisher = new ConfirmPublisher(await conn.createConfirmChannel());
    for (let i = 0; i < 3; i++) {
      await publisher.publish(
        names.eventsExchange,
        EVENT_PUBLISHED_ROUTING_KEY,
        Buffer.from(`event-${i}`),
        { messageId: `event-${i}` },
      );
    }
  });

  afterAll(async () => {
    await conn.close();
  });

  it('reads how many messages each queue holds', async () => {
    const depths = await readQueueDepths(conn, [
      names.dispatchQueue,
      names.laneQueue(0),
    ]);

    expect(depths).toEqual(
      new Map([
        [names.dispatchQueue, 3],
        [names.laneQueue(0), 0],
      ]),
    );
  });

  it('leaves out a queue that does not exist and still reads the ones after it', async () => {
    const missing = `${testingNamespace()}.missing`;

    const depths = await readQueueDepths(conn, [
      names.laneQueue(0),
      missing,
      names.dispatchQueue,
    ]);

    expect(depths).toEqual(
      new Map([
        [names.laneQueue(0), 0],
        [names.dispatchQueue, 3],
      ]),
    );
  });
});
