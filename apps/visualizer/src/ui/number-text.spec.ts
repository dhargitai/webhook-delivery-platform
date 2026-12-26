import { describe, expect, it } from 'vitest';
import { latencyText, rateText, shareText } from './number-text.js';

describe('the text of a number', () => {
  it('shows a dash for what is not known yet, instead of 0', () => {
    expect(shareText(null)).toBe('–');
    expect(latencyText(null)).toBe('–');
  });

  it('never rounds a failure away', () => {
    expect(shareText(0.998)).toBe('99%');
    expect(shareText(1)).toBe('100%');
  });

  it('is no more exact than anyone can read', () => {
    expect(rateText(3.4666)).toBe('3.5');
    expect(latencyText(418.3)).toBe('418 ms');
  });

  it('counts long calls in seconds', () => {
    expect(latencyText(999)).toBe('999 ms');
    expect(latencyText(5_894)).toBe('5.9 s');
    // Not "1000 ms", which its own rounding would make of it.
    expect(latencyText(999.6)).toBe('1.0 s');
  });
});
