import { describe, expect, it } from 'vitest';
import { PALETTE } from './palette.js';

/** How bright a colour looks, from 0 to 1, as WCAG defines it. */
function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => {
    const share = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return share <= 0.03928 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** From 1, no difference at all, to 21, black on white. */
function contrast(one: string, other: string): number {
  const [dark = 0, light = 0] = [luminance(one), luminance(other)].sort(
    (a, b) => a - b,
  );
  return (light + 0.05) / (dark + 0.05);
}

describe('PALETTE', () => {
  it('has text that everyone can read on what is behind it', () => {
    for (const text of [PALETTE.label, PALETTE.labelMuted]) {
      expect(contrast(text, PALETTE.night)).toBeGreaterThan(4.5);
      expect(contrast(text, PALETTE.floor)).toBeGreaterThan(4.5);
    }
  });

  it('has edges of controls that stand out from the page', () => {
    expect(contrast(PALETTE.controlEdge, PALETTE.night)).toBeGreaterThan(3);
  });
});
