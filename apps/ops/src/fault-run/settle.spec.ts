import { MAX_ATTEMPTS } from '@wdp/core';
import { describe, expect, it } from 'vitest';
import type { FaultAttempt } from './fault-report.js';
import { isSettled } from './settle.js';

const delivery = { eventId: 'event-1', endpointId: 'ep-1' };
const attempt = (overrides: Partial<FaultAttempt>): FaultAttempt => ({
  ...delivery,
  attemptNo: 1,
  status: 'success',
  ts: new Date(0),
  called: true,
  ...overrides,
});

describe('isSettled', () => {
  it('settles a delivery that succeeded', () => {
    expect(
      isSettled({
        expected: [delivery],
        attempts: [attempt({ attemptNo: 3 })],
        stopsDone: true,
      }),
    ).toBe(true);
  });

  it('settles a delivery whose last allowed attempt failed, since it is dead-lettered', () => {
    expect(
      isSettled({
        expected: [delivery],
        attempts: [attempt({ attemptNo: MAX_ATTEMPTS, status: 'failure' })],
        stopsDone: true,
      }),
    ).toBe(true);
  });

  it('waits on a delivery that failed an attempt before its last', () => {
    expect(
      isSettled({
        expected: [delivery],
        attempts: [attempt({ attemptNo: MAX_ATTEMPTS - 1, status: 'failure' })],
        stopsDone: true,
      }),
    ).toBe(false);
  });

  it('waits on a delivery with no attempt yet', () => {
    expect(
      isSettled({
        expected: [delivery, { eventId: 'event-2', endpointId: 'ep-1' }],
        attempts: [attempt({})],
        stopsDone: true,
      }),
    ).toBe(false);
  });

  it('waits until the host script has made its last stop', () => {
    expect(
      isSettled({
        expected: [delivery],
        attempts: [attempt({})],
        stopsDone: false,
      }),
    ).toBe(false);
  });
});
