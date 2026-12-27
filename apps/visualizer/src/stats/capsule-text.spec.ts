import { describe, expect, it } from 'vitest';
import { capsuleText } from './capsule-text.js';

describe('capsuleText', () => {
  it('tells how many capsules there are, and how full the lists are', () => {
    expect(capsuleText({ live: 7, drawn: 7, count: 12, capacity: 1_000 })).toBe(
      '7 capsules\n12 of 1000 places used',
    );
  });

  it.each([
    [10, 5, 'showing 1 in 2'],
    [7, 5, 'showing 1 in 1.4'],
    // Rounded to 1 it would say that all are shown.
    [1_001, 1_000, 'showing 1 in 1.1'],
    [3, 0, 'showing none'],
  ])('says so when of %i only %i are drawn', (live, drawn, expected) => {
    const text = capsuleText({ live, drawn, count: 5, capacity: 5 });

    expect(text.split('\n')[0]).toBe(`${live} capsules, ${expected}`);
  });
});
