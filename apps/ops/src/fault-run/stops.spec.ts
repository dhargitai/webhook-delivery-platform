import { describe, expect, it } from 'vitest';
import { parseStops } from './stops.js';

describe('parseStops', () => {
  it('reads each stop and the done marker the host script writes', () => {
    const log = [
      '2026-12-17T12:00:15.000Z SIGKILL',
      '2026-12-17T12:00:30.250Z SIGTERM',
      'done',
      '',
    ].join('\n');

    expect(parseStops(log)).toEqual({
      stops: [
        { at: new Date('2026-12-17T12:00:15.000Z'), signal: 'SIGKILL' },
        { at: new Date('2026-12-17T12:00:30.250Z'), signal: 'SIGTERM' },
      ],
      done: true,
    });
  });

  it('is not done while the script is still stopping workers', () => {
    expect(parseStops('2026-12-17T12:00:15.000Z SIGKILL\n')).toEqual({
      stops: [{ at: new Date('2026-12-17T12:00:15.000Z'), signal: 'SIGKILL' }],
      done: false,
    });
  });

  it('reads an empty log as no stops yet', () => {
    expect(parseStops('')).toEqual({ stops: [], done: false });
  });

  it.each([
    ['a time that is not one', 'yesterday SIGKILL'],
    ['an unknown signal', '2026-12-17T12:00:15.000Z SIGINT'],
    ['a line with no signal', '2026-12-17T12:00:15.000Z'],
    ['a line after done', 'done\n2026-12-17T12:00:15.000Z SIGKILL'],
  ])('refuses %s, naming the line', (_name, log) => {
    expect(() => parseStops(log)).toThrow(/line \d/);
  });
});
