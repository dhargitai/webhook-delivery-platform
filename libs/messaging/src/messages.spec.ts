import { describe, expect, it } from 'vitest';
import {
  attemptLoggedSchema,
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

describe('attemptLoggedSchema', () => {
  const attempt = {
    id: '6756f1c2a1b2c3d4e5f60718',
    endpoint_id: 'endpoint-1',
    event_id: '018f0000-0000-7000-8000-000000000001',
    delivery_id: 'a'.repeat(64),
    attempt_no: 2,
    ts: '2026-12-11T12:00:00.250Z',
    status: 'failure',
    http_status: 503,
    latency_ms: 41,
    response_snippet: 'unavailable',
    error: 'http_error: HTTP 503',
    replay_id: null,
  };
  const logged = { tenantId: 'tenant-a', attempt };

  it('round-trips a logged attempt', () => {
    expect(decodeMessage(encodeMessage(logged), attemptLoggedSchema)).toEqual(
      logged,
    );
  });

  it('takes null for every field an attempt may not have', () => {
    const bare = {
      ...attempt,
      http_status: null,
      response_snippet: null,
      error: null,
      replay_id: null,
    };
    expect(
      attemptLoggedSchema.safeParse({ ...logged, attempt: bare }).success,
    ).toBe(true);
  });

  it.each([
    { name: 'without a tenant', message: { attempt } },
    { name: 'with an empty tenant', message: { tenantId: '', attempt } },
    {
      name: 'with an id that is not an ObjectId in hex',
      message: { ...logged, attempt: { ...attempt, id: 'attempt-1' } },
    },
    {
      name: 'with a time that is not ISO',
      message: { ...logged, attempt: { ...attempt, ts: 'yesterday' } },
    },
    {
      name: 'with an unknown status',
      message: { ...logged, attempt: { ...attempt, status: 'pending' } },
    },
    {
      name: 'with a field the view does not have',
      message: { ...logged, attempt: { ...attempt, tenant_id: 'tenant-a' } },
    },
    {
      name: 'with a nullable field left out rather than null',
      message: {
        ...logged,
        attempt: Object.fromEntries(
          Object.entries(attempt).filter(([key]) => key !== 'replay_id'),
        ),
      },
    },
  ])('refuses a message $name', ({ message }) => {
    expect(() =>
      decodeMessage(encodeMessage(message), attemptLoggedSchema),
    ).toThrow(MalformedMessageError);
  });
});
