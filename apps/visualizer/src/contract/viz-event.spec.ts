import { describe, expect, it } from 'vitest';
import { capsuleKey, parseVizEvent, type VizEvent } from './viz-event.js';

const base = { v: 1, seq: 7, at: 1_500 } as const;
const delivery = {
  deliveryId: 'dlv-1',
  eventId: 'evt-1',
  tenantId: 'tenant-1',
  endpointId: 'ep-1',
};

// Keyed by type, so an event added to the contract without an example here
// does not compile.
const examples: { [T in VizEvent['type']]: Extract<VizEvent, { type: T }> } = {
  'event.published': {
    ...base,
    type: 'event.published',
    eventId: 'evt-1',
    tenantId: 'tenant-1',
    eventType: 'invoice.paid',
  },
  'delivery.created': { ...base, ...delivery, type: 'delivery.created' },
  'attempt.started': {
    ...base,
    ...delivery,
    type: 'attempt.started',
    attempt: 1,
  },
  'attempt.succeeded': {
    ...base,
    ...delivery,
    type: 'attempt.succeeded',
    attempt: 1,
    status: 200,
    latencyMs: 84,
  },
  'attempt.failed': {
    ...base,
    ...delivery,
    type: 'attempt.failed',
    attempt: 2,
    reason: 'http_error',
    status: 503,
    latencyMs: 12,
  },
  'retry.scheduled': {
    ...base,
    ...delivery,
    type: 'retry.scheduled',
    nextAttempt: 3,
    delayMs: 1_000,
    tier: 1,
  },
  'delivery.parked': {
    ...base,
    ...delivery,
    type: 'delivery.parked',
    reason: 'circuit_open',
    delayMs: 5_000,
  },
  'delivery.dead_lettered': {
    ...base,
    ...delivery,
    type: 'delivery.dead_lettered',
    attempts: 8,
  },
  'delivery.replayed': {
    ...base,
    ...delivery,
    type: 'delivery.replayed',
    replayId: 'rpl-1',
  },
  'circuit.changed': {
    ...base,
    type: 'circuit.changed',
    endpointId: 'ep-1',
    state: 'open',
    openUntil: 31_500,
  },
};

describe('parseVizEvent', () => {
  it.each(Object.values(examples))('reads $type whole', (event) => {
    expect(parseVizEvent(event)).toEqual({ ok: true, event });
  });

  it('keeps the replay a delivery belongs to', () => {
    const event = { ...examples['attempt.started'], replayId: 'rpl-1' };

    expect(parseVizEvent(event)).toEqual({ ok: true, event });
  });

  it('reads a failure that made no request', () => {
    const { status: _none, ...failed } = examples['attempt.failed'];
    const event = { ...failed, reason: 'circuit_open', latencyMs: 0 };

    expect(parseVizEvent(event)).toEqual({ ok: true, event });
  });

  it('drops a field it does not know, so a source may add some', () => {
    const event = examples['delivery.created'];

    expect(parseVizEvent({ ...event, payload: 'secret' })).toEqual({
      ok: true,
      event,
    });
  });

  it.each([
    ['not an object', null, ''],
    ['an unknown type', { ...base, type: 'delivery.lost' }, 'type'],
    ['another version', { ...examples['delivery.created'], v: 2 }, 'v'],
    [
      'a missing delivery',
      { ...base, type: 'attempt.started', attempt: 1 },
      'deliveryId',
    ],
    [
      'attempt 0: attempts count from 1',
      { ...examples['attempt.started'], attempt: 0 },
      'attempt',
    ],
    [
      'a negative delay',
      { ...examples['retry.scheduled'], delayMs: -1 },
      'delayMs',
    ],
    [
      'a failure reason the platform does not have',
      { ...examples['attempt.failed'], reason: 'network' },
      'reason',
    ],
    [
      'a replay without its id',
      { ...examples['delivery.replayed'], replayId: undefined },
      'replayId',
    ],
  ])('refuses %s, naming the field', (_case, input, field) => {
    const result = parseVizEvent(input);

    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.problem).toContain(field);
  });
});

describe('capsuleKey', () => {
  it('tells a replay from the original, though they share a delivery id', () => {
    const original = capsuleKey(delivery);
    const replay = capsuleKey({ ...delivery, replayId: 'rpl-1' });
    const another = capsuleKey({ ...delivery, replayId: 'rpl-2' });

    expect(new Set([original, replay, another]).size).toBe(3);
  });

  it('stays the same across the attempts of one delivery', () => {
    expect(capsuleKey(examples['attempt.failed'])).toBe(
      capsuleKey(examples['attempt.started']),
    );
  });
});
