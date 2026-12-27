import { describe, expect, it } from 'vitest';
import { PlaybackClock } from './playback-clock.js';

const FRAME_MS = 1000 / 60;
/** How often the source tells its time. */
const TICK_MS = 100;

/** A source that tells its time as the worker does, and a screen that draws. */
class Session {
  readonly clock = new PlaybackClock();
  /** What the source would say now. */
  source = 0;
  speed = 1;
  private viewer = 0;
  private nextTick = 0;

  /** Returns how far the clock went with each frame, in ms of the story. */
  run(ms: number, { frames = true, ticks = true } = {}): number[] {
    const steps: number[] = [];
    const until = this.viewer + ms;
    while (this.viewer < until) {
      this.viewer += FRAME_MS;
      this.source += ticks ? FRAME_MS * this.speed : 0;
      if (ticks && this.viewer >= this.nextTick) {
        this.nextTick = this.viewer + TICK_MS;
        this.clock.setTime({ now: this.source, speed: this.speed });
      }
      if (!frames) continue;
      const before = this.clock.now;
      this.clock.advance(FRAME_MS);
      steps.push(this.clock.now - before);
      // An event may not have come yet, so this would show a guess.
      expect(this.clock.now).toBeLessThanOrEqual(this.source + 0.001);
    }
    return steps;
  }

  get behind(): number {
    return this.source - this.clock.now;
  }
}

describe('PlaybackClock', () => {
  it('runs evenly, a little behind the source', () => {
    const session = new Session();
    session.run(2_000);

    const steps = session.run(3_000);

    expect(Math.min(...steps)).toBeGreaterThan(FRAME_MS * 0.9);
    expect(Math.max(...steps)).toBeLessThan(FRAME_MS * 1.1);
    // Longer than a tick, so that events come before they are due.
    expect(session.behind).toBeGreaterThan(TICK_MS);
    expect(session.behind).toBeLessThan(TICK_MS * 2.5);
  });

  it('stands still during a pause, and goes on from there', () => {
    const session = new Session();
    session.run(2_000);
    session.speed = 0;
    session.run(TICK_MS * 1.5);

    expect(Math.max(...session.run(3_000))).toBe(0);

    session.speed = 1;
    expect(Math.max(...session.run(1_000))).toBeLessThan(FRAME_MS * 2);
  });

  it('follows another speed, without a jump or a step back', () => {
    const session = new Session();
    session.run(2_000);

    session.speed = 4;
    const faster = session.run(3_000);
    session.speed = 0.5;
    const slower = session.run(3_000);

    expect(faster.at(-1)).toBeCloseTo(FRAME_MS * 4, 0);
    expect(slower.at(-1)).toBeCloseTo(FRAME_MS * 0.5, 0);
    expect(Math.min(...faster, ...slower)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...faster, ...slower)).toBeLessThan(FRAME_MS * 8);
  });

  it('jumps over what it missed in a hidden tab', () => {
    const session = new Session();
    session.run(2_000);
    session.run(60_000, { frames: false });

    session.run(FRAME_MS);

    expect(session.behind).toBeLessThan(TICK_MS * 2.5);
  });

  it('waits when the source goes silent, rather than running ahead', () => {
    const session = new Session();
    session.run(2_000);

    const steps = session.run(5_000, { ticks: false });

    expect(steps.at(-1)).toBe(0);
  });

  it('starts at 0 with every story, and only when there is one', () => {
    const session = new Session();
    session.clock.advance(FRAME_MS);
    expect(session.clock.now).toBe(0);
    session.run(2_000);

    session.clock.reset();

    session.clock.advance(FRAME_MS);
    expect(session.clock.now).toBe(0);
  });

  it('stands still at once while held, and then catches up', () => {
    const clock = new PlaybackClock();
    clock.setTime({ now: 1_000, speed: 1 });
    clock.advance(16);
    const { now } = clock;

    clock.isHeld = true;
    // The source hears of the pause a little later, and goes on until then.
    clock.setTime({ now: 1_100, speed: 1 });
    clock.advance(500);
    expect(clock.now).toBe(now);

    clock.isHeld = false;
    clock.advance(16);
    expect(clock.now).toBeGreaterThan(now);
  });
});
