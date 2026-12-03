import { describe, expect, it } from 'vitest';
import { drainAttempts } from './drain.js';
import type { EarlyAttempt } from './early-attempts.js';
import type { PacerClock } from './pacer.js';
import type { ExpectedDelivery } from './report.js';

/** A clock that moves only when the drain sleeps. */
class FakeClock implements PacerClock {
  private t = 0;

  now(): number {
    return this.t;
  }

  sleep(ms: number): Promise<void> {
    this.t += ms;
    return Promise.resolve();
  }
}

const delivery = (n: number): ExpectedDelivery => ({
  eventId: `event-${n}`,
  endpointId: `endpoint-${n}`,
  onHangingLane: false,
});

const attempt = (
  d: ExpectedDelivery,
  overrides: Partial<EarlyAttempt> = {},
): EarlyAttempt => ({
  eventId: d.eventId,
  endpointId: d.endpointId,
  attemptNo: 1,
  status: 'success',
  ts: new Date(1_000),
  ...overrides,
});

/**
 * Far more polls than any drain here needs. A drain that never stops would
 * otherwise loop forever on resolved promises, which no test timeout can
 * interrupt, so the log fails it instead.
 */
const MAX_POLLS = 100;

/**
 * Returns the given snapshots of the attempt log one poll at a time, then
 * keeps returning the last one, and counts the polls.
 */
function logOf(...snapshots: EarlyAttempt[][]) {
  const log = {
    polls: 0,
    read: () => {
      if (log.polls >= MAX_POLLS) {
        return Promise.reject(
          new Error(`still draining after ${MAX_POLLS} polls`),
        );
      }
      const snapshot =
        snapshots[Math.min(log.polls, snapshots.length - 1)] ?? [];
      log.polls += 1;
      return Promise.resolve(snapshot);
    },
  };
  return log;
}

describe('drainAttempts', () => {
  const a = delivery(1);
  const b = delivery(2);
  const failedFirst = attempt(b, { status: 'failure' });
  const retryOfB = attempt(b, { attemptNo: 2, ts: new Date(7_000) });

  it('keeps polling until a failed first attempt has its retry', async () => {
    const log = logOf(
      [attempt(a), failedFirst],
      [attempt(a), failedFirst],
      [attempt(a), failedFirst, retryOfB],
    );

    const found = await drainAttempts(
      { read: log.read, clock: new FakeClock() },
      { expected: [a, b], deadline: 60_000 },
    );

    expect(log.polls).toBe(3);
    expect(found).toContainEqual(retryOfB);
  });

  it('does not wait on retries of successful first attempts or of deliveries it did not expect', async () => {
    const stranger = delivery(99);
    const log = logOf([
      attempt(a),
      attempt(b),
      attempt(stranger, { status: 'failure' }),
    ]);

    await drainAttempts(
      { read: log.read, clock: new FakeClock() },
      { expected: [a, b], deadline: 60_000 },
    );

    expect(log.polls).toBe(1);
  });

  it('still waits for a first attempt that is not logged yet', async () => {
    const log = logOf([attempt(a)], [attempt(a), attempt(b)]);

    await drainAttempts(
      { read: log.read, clock: new FakeClock() },
      { expected: [a, b], deadline: 60_000 },
    );

    expect(log.polls).toBe(2);
  });

  it('gives up at the deadline and returns what it has', async () => {
    const clock = new FakeClock();
    const log = logOf([attempt(a), failedFirst]);

    const found = await drainAttempts(
      { read: log.read, clock },
      { expected: [a, b], deadline: 5_000 },
    );

    expect(clock.now()).toBe(5_000);
    expect(found).toEqual([attempt(a), failedFirst]);
  });

  it('judges a delivery by its earliest first attempt', async () => {
    // At-least-once: a worker crash can log attempt 1 again, and only the
    // earliest copy says whether a retry is coming.
    const log = logOf([
      attempt(a),
      attempt(b, { ts: new Date(1_000) }),
      attempt(b, { status: 'failure', ts: new Date(2_000) }),
    ]);

    await drainAttempts(
      { read: log.read, clock: new FakeClock() },
      { expected: [a, b], deadline: 60_000 },
    );

    expect(log.polls).toBe(1);
  });
});
