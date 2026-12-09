import type { DispatchableEvent } from '@wdp/core';
import { encodeMessage, MalformedMessageError } from '@wdp/messaging';
import type { ConsumeMessage } from 'amqplib';
import { beforeEach, describe, expect, it } from 'vitest';
import { EventMessageHandler } from './event-message-handler.js';

class FakeDispatcher {
  readonly events: DispatchableEvent[] = [];
  failWith: Error | undefined;

  async handle(event: DispatchableEvent): Promise<number> {
    if (this.failWith) throw this.failWith;
    this.events.push(event);
    return 0;
  }
}

const message = (body: Buffer) => ({ content: body }) as ConsumeMessage;

const valid = {
  eventId: '018f0000-0000-7000-8000-000000000001',
  tenantId: 'tenant-a',
  eventType: 'invoice.paid',
  payload: { invoice: 'INV-42' },
  createdAt: '2026-11-11T10:00:00.000Z',
};

describe('EventMessageHandler', () => {
  let dispatcher: FakeDispatcher;
  let handler: EventMessageHandler;

  beforeEach(() => {
    dispatcher = new FakeDispatcher();
    handler = new EventMessageHandler(dispatcher);
  });

  it('decodes the event a message carries', () => {
    expect(handler.decode(message(encodeMessage(valid)))).toEqual({
      eventId: valid.eventId,
      tenantId: 'tenant-a',
      eventType: 'invoice.paid',
      payload: { invoice: 'INV-42' },
    });
  });

  it('decodes a replay with its id and the endpoint it is narrowed to', () => {
    const replayId = '018f0000-0000-7000-8000-0000000000aa';

    expect(
      handler.decode(
        message(
          encodeMessage({ ...valid, replayId, endpointId: 'endpoint-1' }),
        ),
      ),
    ).toMatchObject({ replayId, endpointId: 'endpoint-1' });
  });

  it('decodes an original event without replay fields', () => {
    const event = handler.decode(message(encodeMessage(valid)));

    expect(event).not.toHaveProperty('replayId');
    expect(event).not.toHaveProperty('endpointId');
  });

  it('rejects a body that is not JSON', () => {
    expect(() => handler.decode(message(Buffer.from('{broken')))).toThrow(
      MalformedMessageError,
    );
  });

  it('rejects a message that breaks the event contract', () => {
    const { eventId: _removed, ...withoutId } = valid;

    expect(() => handler.decode(message(encodeMessage(withoutId)))).toThrow(
      MalformedMessageError,
    );
  });

  it('hands a decoded event to the dispatcher and returns how many jobs it made', async () => {
    const event = handler.decode(message(encodeMessage(valid)));

    await expect(handler.dispatch(event)).resolves.toBe(0);

    expect(dispatcher.events).toEqual([event]);
  });

  it('lets a dispatcher failure through, for the failure handler to park', async () => {
    dispatcher.failWith = new Error('broker refused a job');

    await expect(
      handler.dispatch(handler.decode(message(encodeMessage(valid)))),
    ).rejects.toThrow('broker refused a job');
  });
});
