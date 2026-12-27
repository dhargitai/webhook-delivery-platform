import type { StoryTime } from '../sources/event-source.js';

/**
 * How far behind the source the scene runs, in ms of the viewer's time. Events
 * come in batches, 10 a second. With less than the time between two of them,
 * an event would often come after the moment it has to be shown.
 */
const DELAY_MS = 150;

/**
 * Off by more than this, in ms, the clock jumps instead of catching up. This
 * happens after a hidden tab: nobody wants to see minutes of it in a hurry.
 */
const JUMP_MS = 1_000;

/** Off by this much, in ms, it catches up as fast as it may. Closer, slower. */
const CATCH_UP_MS = 500;
/** The most that its speed may differ for that: half as much more or less. */
const CATCH_UP_SHARE = 0.5;

/**
 * The time in the story that the scene shows.
 *
 * The source tells its time 10 times a second, and the screen draws 60 times.
 * So this runs by itself in between, and only bends its speed a little to stay
 * with the source: set right each time, everything would move in jerks. It
 * never goes past what the source has told, because an event could still come.
 */
export class PlaybackClock {
  private story = 0;
  /** What the source told last. Null until there is a story. */
  private heard: StoryTime | null = null;
  /**
   * Stands still while this is set. A source that is told to pause hears of it a
   * little later; this stops the scene in the very frame.
   */
  isHeld = false;
  /** The viewer's time since then, in ms. */
  private sinceHeard = 0;

  /** In ms on the clock of the source, as `at` of an event is. */
  get now(): number {
    return this.story;
  }

  /** The same in seconds, as the scene counts. */
  get seconds(): number {
    return this.story / 1_000;
  }

  /** Another story starts, from 0. */
  reset(): void {
    this.story = 0;
    this.heard = null;
  }

  setTime(time: StoryTime): void {
    this.heard = time;
    this.sinceHeard = 0;
  }

  /** Call once for every frame, with the viewer's time since the last, in ms. */
  advance(elapsedMs: number): void {
    if (this.heard === null || this.isHeld) return;
    const { now, speed } = this.heard;
    this.sinceHeard += elapsedMs;
    if (speed === 0) return;

    // The source went on since it told its time, unless it has gone silent.
    const waited = Math.min(this.sinceHeard, DELAY_MS);
    const target = now + (waited - DELAY_MS) * speed;
    const off = target - this.story;
    if (Math.abs(off) > JUMP_MS * Math.max(1, speed)) {
      this.story = Math.max(0, target);
      return;
    }
    const bend = Math.min(1, Math.max(-1, off / speed / CATCH_UP_MS));
    const next = this.story + elapsedMs * speed * (1 + bend * CATCH_UP_SHARE);
    this.story = Math.max(this.story, Math.min(next, now));
  }
}
