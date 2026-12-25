import { describe, expect, it } from 'vitest';
import { CALM } from '../tuning/calm.js';
import { HATCH } from '../tuning/hatch.js';
import { Hatch, type HatchSettings } from './hatch.js';

const settings = (more: Partial<HatchSettings> = {}): HatchSettings => ({
  ...HATCH,
  ...more,
});

/** How far open it is in every frame of `seconds`. */
function watch(
  hatch: Hatch,
  using: HatchSettings,
  { from, seconds, fps = 60 }: { from: number; seconds: number; fps?: number },
): number[] {
  return Array.from({ length: Math.round(seconds * fps) + 1 }, (_, frame) =>
    hatch.at(from + frame / fps, using),
  );
}

describe('Hatch', () => {
  const using = settings();

  it('stands ajar while nothing happens', () => {
    const seen = watch(new Hatch(), using, { from: 0, seconds: 1 });

    expect(new Set(seen)).toEqual(new Set([HATCH.ajar]));
  });

  it('opens wide for a capsule, and is ajar again soon', () => {
    const hatch = new Hatch();
    hatch.hit('gulp', 1);
    const seen = watch(hatch, using, { from: 0.9, seconds: 3 });

    expect(Math.max(...seen)).toBeGreaterThan(0.85);
    expect(seen.at(-1)).toBeCloseTo(HATCH.ajar, 2);
  });

  it('shuts at once on a refused one, and is ajar again soon', () => {
    const hatch = new Hatch();
    hatch.hit('slam', 1);
    const seen = watch(hatch, using, { from: 1, seconds: 3, fps: 240 });

    expect(Math.min(...seen.slice(0, 0.15 * 240))).toBeLessThan(0.05);
    expect(seen.at(-1)).toBeCloseTo(HATCH.ajar, 2);
  });

  it('never leaves its frame, however often it is hit', () => {
    const hatch = new Hatch();
    for (let i = 0; i < 40; i++) hatch.hit(i % 3 ? 'slam' : 'gulp', i * 0.13);
    const seen = watch(hatch, using, { from: 0, seconds: 8 });

    expect(Math.min(...seen)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...seen)).toBeLessThanOrEqual(1);
  });

  it('moves the same on a slow screen as on a quick one', () => {
    const at = (fps: number) => {
      const hatch = new Hatch();
      hatch.hit('gulp', 0.21);
      hatch.hit('slam', 0.52);
      const seen = watch(hatch, using, { from: 0, seconds: 1.5, fps });
      return [0.3, 0.6, 0.7, 1, 1.5].map(
        (time) => seen[Math.round(time * fps)],
      );
    };

    at(30).forEach((open, i) => expect(open).toBeCloseTo(at(120)[i]!, 1));
  });

  it('starts afresh when time goes back, as with another story', () => {
    const hatch = new Hatch();
    hatch.hit('slam', 9);
    hatch.at(9.1, using);

    expect(hatch.at(0, using)).toBe(HATCH.ajar);
  });

  it('goes on from where it is when it is hit again', () => {
    const hatch = new Hatch();
    hatch.hit('gulp', 0);
    const before = hatch.at(0.2, using);
    hatch.hit('slam', 0.2);

    expect(before).toBeGreaterThan(0.7);
    expect(Math.abs(hatch.at(0.201, using) - before)).toBeLessThan(0.05);
  });

  it('takes exactly as long as it should to slam', () => {
    const hatch = new Hatch();
    hatch.hit('slam', 0);
    const slow = settings({ slam: 0.2 });

    expect(hatch.at(0.18, slow)).toBeGreaterThan(0.05);
    expect(hatch.at(0.2, slow)).toBeCloseTo(0, 1);
  });

  it('closes softly and stays put for those who want less motion', () => {
    const hatch = new Hatch();
    hatch.hit('slam', 0);
    const calm = settings(CALM.hatch);
    const seen = watch(hatch, calm, { from: 0, seconds: 3 });
    const steps = seen.slice(1).map((open, i) => open - seen[i]!);

    // Down once and up once: no bounce, and nothing past where it should be.
    const down = steps.filter((step) => step < -1e-3);
    expect(steps.slice(0, down.length).every((step) => step <= 0)).toBe(true);
    expect(Math.max(...seen)).toBeLessThan(HATCH.ajar + 0.01);
    expect(Math.min(...seen)).toBeLessThan(0.02);
    // A normal slam moves about five times as far in a frame.
    expect(Math.max(...steps.map(Math.abs))).toBeLessThan(0.055);
  });
});
