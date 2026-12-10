import type { AttemptOutcome, AttemptRecord } from '@wdp/core';
import { describe, expect, it } from 'vitest';
import { attemptObservation } from './attempt-metrics.js';

// A UUIDv7 made at 2026-11-28T12:00:00.123Z (0x01a22206ca7b ms).
const EVENT_ID = '01a22206-ca7b-7abc-9def-0123456789ab';
const ACCEPTED_AT = 1_795_867_200_123;

const record = (overrides: Partial<AttemptRecord> = {}): AttemptRecord => ({
  tenantId: 'tenant-1',
  endpointId: 'endpoint-1',
  eventId: EVENT_ID,
  deliveryId: 'delivery-1',
  attemptNo: 1,
  ts: new Date(ACCEPTED_AT + 4_200),
  status: 'success',
  latencyMs: 31,
  ...overrides,
});

const delivered: AttemptOutcome = {
  kind: 'delivered',
  status: 200,
  latencyMs: 31,
  snippet: 'ok',
};

describe('attemptObservation', () => {
  it('counts a delivered attempt as a success, with its call latency', () => {
    expect(attemptObservation(record({ attemptNo: 2 }), delivered)).toEqual({
      outcome: 'success',
      callLatencyMs: 31,
    });
  });

  it.each<AttemptOutcome & { kind: 'failed' }>([
    { kind: 'failed', failure: 'http_error', status: 503, latencyMs: 31 },
    { kind: 'failed', failure: 'timeout', error: 'no answer', latencyMs: 31 },
  ])(
    'counts a failure under its kind ($failure), with its call latency',
    (outcome) => {
      expect(
        attemptObservation(
          record({ attemptNo: 2, status: 'failure' }),
          outcome,
        ),
      ).toEqual({ outcome: outcome.failure, callLatencyMs: 31 });
    },
  );

  it('counts an attempt failed on an open circuit with no call latency, since no call was made', () => {
    expect(
      attemptObservation(record({ attemptNo: 2, latencyMs: 0 }), {
        kind: 'failed',
        failure: 'circuit_open',
        latencyMs: 0,
      }),
    ).toEqual({ outcome: 'circuit_open' });
  });

  it("measures a first attempt from the acceptance time in its event's id", () => {
    expect(attemptObservation(record(), delivered)).toEqual({
      outcome: 'success',
      callLatencyMs: 31,
      firstAttemptLatencyMs: 4_200,
    });
  });

  it.each([
    { name: 'a later attempt', overrides: { attemptNo: 2 } },
    { name: "a replay's first attempt", overrides: { replayId: 'replay-1' } },
    {
      name: 'an event id that is not a UUIDv7',
      overrides: { eventId: '01a22206-ca7b-4abc-9def-0123456789ab' },
    },
  ])('measures no first-attempt latency for $name', ({ overrides }) => {
    expect(attemptObservation(record(overrides), delivered)).not.toHaveProperty(
      'firstAttemptLatencyMs',
    );
  });

  it.each<AttemptOutcome>([
    { kind: 'skipped', reason: 'endpoint_missing' },
    { kind: 'deferred', reason: 'rate_limited' },
  ])(
    'describes nothing for a $kind job, which is not an attempt',
    (outcome) => {
      expect(attemptObservation(record(), outcome)).toBeNull();
    },
  );
});
