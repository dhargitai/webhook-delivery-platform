import { describe, expect, it } from 'vitest';
import { FrameMeter } from './frame-meter.js';

/** Frames that start `gap` ms apart, each with `work` ms of JavaScript. */
function play(
  meter: FrameMeter,
  {
    from,
    gap,
    work,
    frames,
  }: Record<'from' | 'gap' | 'work' | 'frames', number>,
): void {
  for (let i = 0; i < frames; i++) {
    const start = from + i * gap;
    meter.begin(start);
    meter.end(start + work, 40);
  }
}

describe('FrameMeter', () => {
  it('tells the time between frames apart from the work inside them', () => {
    const meter = new FrameMeter(1_000);
    play(meter, { from: 0, gap: 20, work: 5, frames: 40 });

    expect(meter.read()).toEqual({
      fps: 50,
      slowestMs: 20,
      workMs: 5,
      drawCalls: 40,
    });
  });

  it('shows one long frame, which the average hides', () => {
    const meter = new FrameMeter(1_000);
    play(meter, { from: 0, gap: 10, work: 1, frames: 11 });
    play(meter, { from: 200, gap: 10, work: 1, frames: 11 });

    expect(meter.read()?.slowestMs).toBe(100);
  });

  it('forgets what is older than its window, such as the time before a pause', () => {
    const meter = new FrameMeter(1_000);
    play(meter, { from: 0, gap: 100, work: 90, frames: 10 });
    play(meter, { from: 60_000, gap: 10, work: 2, frames: 51 });

    expect(meter.read()).toMatchObject({ fps: 100, slowestMs: 10, workMs: 2 });
  });

  it('has nothing to say before there are two frames to compare', () => {
    const meter = new FrameMeter(1_000);
    expect(meter.read()).toBeNull();
    play(meter, { from: 0, gap: 10, work: 1, frames: 1 });
    expect(meter.read()).toBeNull();
  });
});
