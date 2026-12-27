import { MAX_ATTEMPTS } from '@wdp/core/retry-policy';
import type { CapsuleEvent } from '../engine/capsule-moves.js';
import type { CapsuleLeg, JourneyListener } from '../engine/journeys.js';
import { INTRO } from '../tuning/intro.js';

/**
 * The cards of the introduction. After most of them something happens in the
 * scene, up to the moment that the next card is about.
 *
 * - `welcome`: who sends and who receives.
 * - `send`: a message reaches both.
 * - `problem`: one is refused, and waits in the loop.
 * - `again`: it waits there through attempt after attempt, and is refused again.
 * - `dead`: it falls into the bin.
 * - `traffic`: the usual traffic starts.
 */
export const INTRO_STEPS = [
  'welcome',
  'send',
  'problem',
  'again',
  'dead',
  'traffic',
] as const;
export type IntroStep = (typeof INTRO_STEPS)[number];

/** What has to happen, for someone else to do. */
export interface IntroCues {
  /** The capsule leaves the loop for its last attempt. */
  slowDown(): void;
  /** What this step had to show has been seen. */
  done(): void;
}

/**
 * Watches the capsules of the introduction, and says when a step has shown what
 * it had to. It goes by what they do and not by a list of times, so another
 * speed or another wait needs no new list.
 */
export class Intro implements Pick<JourneyListener, 'begin'> {
  private isOn = false;
  /** What is shown now. Undefined while a card waits for the visitor. */
  private step: IntroStep | undefined;
  private arrived = 0;
  /** When the step is done, on the clock of the story. */
  private doneMs: number | undefined;

  constructor(private readonly cues: IntroCues) {}

  /** A story starts with the introduction. */
  start(): void {
    this.stop();
    this.isOn = true;
  }

  stop(): void {
    this.isOn = false;
    this.step = undefined;
    this.doneMs = undefined;
  }

  /** The visitor confirmed the card of this step. */
  play(step: IntroStep): void {
    this.step = step;
    this.arrived = 0;
    this.doneMs = undefined;
  }

  /**
   * The attempts between the first and the last are not shown on their way to
   * the building: they are all alike, and only the stripes count them.
   */
  hides(event: CapsuleEvent): boolean {
    return (
      this.isOn &&
      event.endpointId === INTRO.troubled &&
      'attempt' in event &&
      event.attempt > 1 &&
      event.attempt < MAX_ATTEMPTS
    );
  }

  begin(_key: string, { kind, look, startMs, durationMs }: CapsuleLeg): void {
    const { pause } = INTRO;
    const endMs = startMs + durationMs;
    switch (this.step) {
      case 'send':
        if (kind !== 'accept') return;
        this.arrived++;
        if (this.arrived === INTRO.receivers.length) {
          this.doneMs = endMs + pause.arrived;
        }
        return;
      case 'problem':
        if (kind === 'circle') this.doneMs ??= startMs + pause.inLoop;
        return;
      case 'again':
        if (kind === 'fromLoop') this.cues.slowDown();
        if (kind === 'bounce' && look.failures === MAX_ATTEMPTS) {
          this.doneMs = startMs + pause.refused;
        }
        return;
      case 'dead':
        if (kind === 'drop') this.doneMs = endMs + pause.landed;
        return;
      default:
        return;
    }
  }

  /** `nowMs` is the moment of the story that the scene shows. */
  advance(nowMs: number): void {
    if (this.doneMs === undefined || nowMs < this.doneMs) return;
    this.step = undefined;
    this.doneMs = undefined;
    this.cues.done();
  }
}
