import { describe, expect, it } from 'vitest';
import {
  decodeMessage,
  deliveryRequestedSchema,
  encodeMessage,
  eventPublishedSchema,
  MalformedMessageError,
} from './messages.js';

const event = {
  eventId: '018f0000-0000-7000-8000-000000000001',
  tenantId: 'tenant-a',
  eventType: 'invoice.paid',
  payload: { invoice: 'INV-42', lines: [1, 2, { a: null }] },
  createdAt: '2026-11-11T10:00:00.000Z',
};

const delivery = {
  deliveryId: 'a'.repeat(64),
  eventId: event.eventId,
  tenantId: 'tenant-a',
  endpointId: 'endpoint-1',
  eventType: 'invoice.paid',
  payload: { invoice: 'INV-42' },
};

describe('encodeMessage / decodeMessage', () => {
  it('round-trips an event message', () => {
    expect(decodeMessage(encodeMessage(event), eventPublishedSchema)).toEqual(
      event,
    );
  });

  it('round-trips a delivery message', () => {
    expect(
      decodeMessage(encodeMessage(delivery), deliveryRequestedSchema),
    ).toEqual(delivery);
  });

  it('keeps the attempt number of a retried delivery, and leaves a first delivery without one', () => {
    expect(
      decodeMessage(
        encodeMessage({ ...delivery, attemptNo: 3 }),
        deliveryRequestedSchema,
      ).attemptNo,
    ).toBe(3);
    expect(
      decodeMessage(encodeMessage(delivery), deliveryRequestedSchema).attemptNo,
    ).toBeUndefined();
  });

  it.each([0, -1, 1.5, '2'])('rejects an attempt number of %j', (attemptNo) => {
    expect(() =>
      decodeMessage(
        encodeMessage({ ...delivery, attemptNo }),
        deliveryRequestedSchema,
      ),
    ).toThrow(MalformedMessageError);
  });

  it('keeps the time a delivery spent parked on an open circuit, and leaves a job never deferred without one', () => {
    expect(
      decodeMessage(
        encodeMessage({ ...delivery, deferredMs: 25_000 }),
        deliveryRequestedSchema,
      ).deferredMs,
    ).toBe(25_000);
    expect(
      decodeMessage(encodeMessage(delivery), deliveryRequestedSchema)
        .deferredMs,
    ).toBeUndefined();
  });

  it.each([0, -1, 1.5, '2'])(
    'rejects a circuit deferral time of %j',
    (deferredMs) => {
      expect(() =>
        decodeMessage(
          encodeMessage({ ...delivery, deferredMs }),
          deliveryRequestedSchema,
        ),
      ).toThrow(MalformedMessageError);
    },
  );

  it('keeps the replay an event message belongs to, and the one endpoint it is narrowed to', () => {
    const replay = {
      ...event,
      replayId: '018f0000-0000-7000-8000-0000000000aa',
      endpointId: 'endpoint-1',
    };

    expect(decodeMessage(encodeMessage(replay), eventPublishedSchema)).toEqual(
      replay,
    );
    expect(
      decodeMessage(encodeMessage(event), eventPublishedSchema),
    ).not.toHaveProperty('replayId');
  });

  it('rejects an event message narrowed to one endpoint without being a replay, and names the field', () => {
    expect(() =>
      decodeMessage(
        encodeMessage({ ...event, endpointId: 'endpoint-1' }),
        eventPublishedSchema,
      ),
    ).toThrow(/endpointId/);
  });

  it('rejects a replay id that is not a UUID', () => {
    expect(() =>
      decodeMessage(
        encodeMessage({ ...event, replayId: 'replay-1' }),
        eventPublishedSchema,
      ),
    ).toThrow(MalformedMessageError);
  });

  it('keeps the replay a delivery belongs to, and leaves an original delivery without one', () => {
    const replayId = '018f0000-0000-7000-8000-0000000000aa';

    expect(
      decodeMessage(
        encodeMessage({ ...delivery, replayId }),
        deliveryRequestedSchema,
      ).replayId,
    ).toBe(replayId);
    expect(
      decodeMessage(encodeMessage(delivery), deliveryRequestedSchema),
    ).not.toHaveProperty('replayId');
  });

  it.each([
    { name: 'an array', payload: [1, 2] },
    { name: 'a string', payload: 'text' },
    { name: 'null', payload: null },
  ])('keeps $name payload as is', ({ payload }) => {
    const decoded = decodeMessage(
      encodeMessage({ ...event, payload }),
      eventPublishedSchema,
    );

    expect(decoded.payload).toEqual(payload);
  });

  it('rejects a body that is not JSON', () => {
    expect(() =>
      decodeMessage(Buffer.from('{not json'), eventPublishedSchema),
    ).toThrow(MalformedMessageError);
  });

  it.each(['eventId', 'tenantId', 'eventType', 'createdAt'] as const)(
    'rejects an event message without %s',
    (field) => {
      const { [field]: _removed, ...rest } = event;

      expect(() =>
        decodeMessage(encodeMessage(rest), eventPublishedSchema),
      ).toThrow(MalformedMessageError);
    },
  );

  it.each([
    'deliveryId',
    'eventId',
    'tenantId',
    'endpointId',
    'eventType',
  ] as const)('rejects a delivery message without %s', (field) => {
    const { [field]: _removed, ...rest } = delivery;

    expect(() =>
      decodeMessage(encodeMessage(rest), deliveryRequestedSchema),
    ).toThrow(MalformedMessageError);
  });

  it('rejects a field of the wrong type and names it', () => {
    let error: unknown;
    try {
      decodeMessage(
        encodeMessage({ ...event, eventId: 5 }),
        eventPublishedSchema,
      );
    } catch (e) {
      error = e;
    }

    expect(error).toBeInstanceOf(MalformedMessageError);
    expect((error as Error).message).toContain('eventId');
  });

  it('rejects a createdAt that is not an ISO timestamp', () => {
    expect(() =>
      decodeMessage(
        encodeMessage({ ...event, createdAt: 'yesterday' }),
        eventPublishedSchema,
      ),
    ).toThrow(MalformedMessageError);
  });
});
