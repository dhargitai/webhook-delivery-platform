import { describe, expect, it } from 'vitest';
import { parseStops } from './stops.js';

describe('parseStops', () => {
  it('reads each stop, issued and returned, and the done marker the host script writes', () => {
    const log = [
      '2026-12-17T12:00:15.000Z 2026-12-17T12:00:16.700Z SIGKILL',
      '2026-12-17T12:00:30.250Z 2026-12-17T12:00:34.000Z SIGTERM',
      'done',
      '',
    ].join('\n');

    expect(parseStops(log)).toEqual({
      stops: [
        {
          from: new Date('2026-12-17T12:00:15.000Z'),
          to: new Date('2026-12-17T12:00:16.700Z'),
          signal: 'SIGKILL',
        },
        {
          from: new Date('2026-12-17T12:00:30.250Z'),
          to: new Date('2026-12-17T12:00:34.000Z'),
          signal: 'SIGTERM',
        },
      ],
      done: true,
    });
  });

  it('is not done while the script is still stopping workers', () => {
    expect(
      parseStops('2026-12-17T12:00:15.000Z 2026-12-17T12:00:15.900Z SIGKILL\n'),
    ).toMatchObject({ done: false });
  });

  it('reads an empty log as no stops yet', () => {
    expect(parseStops('')).toEqual({ stops: [], done: false });
  });

  it.each([
    ['a time that is not one', 'yesterday 2026-12-17T12:00:15.000Z SIGKILL'],
    ['an end that is not a time', '2026-12-17T12:00:15.000Z later SIGKILL'],
    ['a single time', '2026-12-17T12:00:15.000Z SIGKILL'],
    [
      'an end before its start',
      '2026-12-17T12:00:16.000Z 2026-12-17T12:00:15.000Z SIGKILL',
    ],
    [
      'an unknown signal',
      '2026-12-17T12:00:15.000Z 2026-12-17T12:00:15.500Z SIGINT',
    ],
    [
      'a line after done',
      'done\n2026-12-17T12:00:15.000Z 2026-12-17T12:00:15.500Z SIGKILL',
    ],
  ])('refuses %s, naming the line', (_name, log) => {
    expect(() => parseStops(log)).toThrow(/line \d/);
  });
});
