import { describe, expect, it } from 'vitest';
import { retrySchedule } from './retry-schedule.js';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

describe('retrySchedule', () => {
  it("follows the platform's schedule: 7 waits, then the dead-letter queue", () => {
    const waits = retrySchedule(600).map((step) => step.wait?.realMs ?? 'dead');

    expect(waits).toEqual([
      5 * SECOND,
      30 * SECOND,
      5 * MINUTE,
      30 * MINUTE,
      2 * HOUR,
      5 * HOUR,
      10 * HOUR,
      'dead',
    ]);
  });

  it('compresses each wait, but never below what a viewer can see', () => {
    const waits = retrySchedule(600).map((step) => step.wait?.simulatedMs);

    expect(waits).toEqual([
      3.5 * SECOND,
      3.5 * SECOND,
      3.5 * SECOND,
      3.5 * SECOND,
      12 * SECOND,
      30 * SECOND,
      60 * SECOND,
      undefined,
    ]);
  });

  it('numbers the attempts from 1, as the platform does', () => {
    expect(retrySchedule(600).map((step) => step.attempt)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ]);
  });
});
