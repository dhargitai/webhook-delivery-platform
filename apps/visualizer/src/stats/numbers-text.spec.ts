import { describe, expect, it } from 'vitest';
import { numbersText } from './numbers-text.js';

const QUIET = {
  deliveredPerSecond: 0,
  successRate: null,
  latencyMs: null,
  waiting: 0,
  dead: 0,
};

describe('numbersText', () => {
  it('says what each number is about', () => {
    const text = numbersText({
      deliveredPerSecond: 3.46,
      successRate: 0.634,
      latencyMs: 418,
      waiting: 40,
      dead: 12,
    });

    expect(text).toBe(
      [
        '3.5 delivered per second',
        '63% of finished deliveries delivered',
        '418 ms for 95% of calls',
        '40 waiting',
        '12 dead letters',
      ].join('\n'),
    );
  });

  it('shows a dash for what is not known yet, instead of 0', () => {
    expect(numbersText(QUIET)).toContain('– of finished deliveries');
    expect(numbersText(QUIET)).toContain('– for 95% of calls');
  });

  it('never rounds a failure away', () => {
    const text = numbersText({ ...QUIET, successRate: 0.998 });

    expect(text).toContain('99% of finished');
  });
});
