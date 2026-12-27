import { describe, expect, it } from 'vitest';
import type { CapsuleEvent } from '../engine/capsule-moves.js';
import type { CapsuleLeg, DrawnMove } from '../engine/journeys.js';
import { INTRO } from '../tuning/intro.js';
import { Intro } from './intro.js';

function setUp() {
  const cues: string[] = [];
  const intro = new Intro({
    slowDown: () => cues.push('slow'),
    done: () => cues.push('done'),
  });
  const begin = (
    kind: DrawnMove,
    { failures = 0, ...leg }: Partial<CapsuleLeg> & { failures?: number } = {},
  ) =>
    intro.begin('a capsule', {
      kind,
      look: { status: 'capsule', failures },
      endpointId: INTRO.troubled,
      startMs: 1_000,
      durationMs: 0,
      tube: 'a tube',
      from: 0,
      to: 1,
      ...leg,
    });
  /** Whether it says that the step is done, and that only once. */
  const isDoneAt = (nowMs: number) => {
    cues.length = 0;
    intro.advance(nowMs);
    intro.advance(nowMs);
    return cues.join();
  };
  return { cues, intro, begin, isDoneAt };
}

describe('Intro', () => {
  it('lets the message arrive at both receivers', () => {
    const { intro, begin, isDoneAt } = setUp();
    intro.play('send');
    begin('accept', { endpointId: 'bakery-kitchen', durationMs: 300 });
    expect(isDoneAt(60_000)).toBe('');

    begin('accept', { startMs: 2_000, durationMs: 300 });

    expect(isDoneAt(2_299)).toBe('');
    expect(isDoneAt(60_000)).toBe('done');
  });

  it('stops with the refused capsule in the loop', () => {
    const { intro, begin, isDoneAt } = setUp();
    intro.play('problem');
    begin('bounce', { failures: 1 });
    begin('toLoop', { failures: 1 });
    expect(isDoneAt(60_000)).toBe('');

    begin('circle', { failures: 1 });

    expect(isDoneAt(1_000)).toBe('');
    expect(isDoneAt(60_000)).toBe('done');
  });

  it('hurries until the last attempt sets off, and stops when it is refused', () => {
    const { cues, intro, begin, isDoneAt } = setUp();
    intro.play('again');
    for (const failures of [2, 3, 4, 5, 6, 7]) begin('circle', { failures });
    expect(cues).toEqual([]);

    begin('fromLoop', { failures: 7 });
    expect(cues).toEqual(['slow']);
    begin('deliver', { failures: 7 });
    expect(isDoneAt(60_000)).toBe('');

    begin('bounce', { failures: 8 });
    expect(isDoneAt(60_000)).toBe('done');
  });

  it('stops only after the capsule has landed in the bin', () => {
    const { intro, begin, isDoneAt } = setUp();
    intro.play('dead');
    begin('drop', { failures: 8, durationMs: 1_500 });

    expect(isDoneAt(2_500)).toBe('');
    expect(isDoneAt(60_000)).toBe('done');
  });

  it('hides the attempts between the first and the last, while it plays', () => {
    const { intro } = setUp();
    const attempt = (no: number, endpointId: string = INTRO.troubled) =>
      ({ type: 'attempt.started', attempt: no, endpointId }) as CapsuleEvent;
    const hidden = () => [1, 2, 7, 8].filter((no) => intro.hides(attempt(no)));
    expect(hidden()).toEqual([]);

    intro.start();
    expect(hidden()).toEqual([2, 7]);
    expect(intro.hides(attempt(2, 'clinic-calendar'))).toBe(false);

    intro.stop();
    expect(hidden()).toEqual([]);
  });

  it('leaves the usual traffic alone once it is over', () => {
    const { cues, intro, begin, isDoneAt } = setUp();
    intro.play('again');
    intro.stop();

    begin('fromLoop', { failures: 7 });
    begin('bounce', { failures: 8 });

    expect(cues).toEqual([]);
    expect(isDoneAt(60_000)).toBe('');
  });
});
