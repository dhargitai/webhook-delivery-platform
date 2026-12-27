import { describe, expect, it } from 'vitest';
import type { CapsuleLeg, DrawnMove } from '../engine/journeys.js';
import { StoryNumbers } from './story-numbers.js';

const WINDOW_MS = 10_000;

/** Numbers that are told of legs by hand. */
function tell() {
  const numbers = new StoryNumbers(WINDOW_MS);
  let capsules = 0;
  const begin = (
    kind: DrawnMove,
    startMs: number,
    {
      key = `capsule-${++capsules}`,
      endpointId = 'kitchen',
      durationMs = 0,
      latencyMs,
    }: {
      key?: string;
      endpointId?: string;
      durationMs?: number;
      latencyMs?: number;
    } = {},
  ) => {
    const leg: CapsuleLeg = {
      kind,
      startMs,
      durationMs,
      latencyMs,
      endpointId,
      look: { status: 'capsule', failures: 0 },
      tube: 'a tube',
      from: 0,
      to: 1,
    };
    numbers.begin(key, leg);
  };
  return { numbers, begin };
}

describe('StoryNumbers', () => {
  it('knows no rate and no latency before anything has ended', () => {
    const { numbers } = tell();

    expect(numbers.read(0)).toEqual({
      deliveredPerSecond: 0,
      successRate: null,
      latencyMs: null,
      waiting: 0,
      dead: 0,
    });
  });

  it('counts the deliveries of the last seconds, and forgets older ones', () => {
    const { numbers, begin } = tell();
    for (const at of [1_000, 9_000, 10_500, 11_000]) begin('accept', at);

    // The first one is 11 s ago, the window is 10 s long.
    expect(numbers.read(12_000).deliveredPerSecond).toBeCloseTo(0.3);
    expect(numbers.read(20_600).deliveredPerSecond).toBeCloseTo(0.1);
    expect(numbers.read(60_000).deliveredPerSecond).toBe(0);
  });

  it('does not start low while the story is younger than its window', () => {
    const { numbers, begin } = tell();
    for (const at of [1_000, 2_000, 3_000, 4_000]) begin('accept', at);

    expect(numbers.read(4_000).deliveredPerSecond).toBeCloseTo(1);
  });

  it('takes the success rate from finished deliveries only', () => {
    const { numbers, begin } = tell();
    begin('accept', 1_000);
    begin('accept', 1_000);
    begin('accept', 1_000);
    // Refused, stopped and still going round: none of these has finished.
    begin('bounce', 1_000, { latencyMs: 5 });
    begin('toBarrier', 1_000);
    begin('toLoop', 1_000);
    begin('drop', 1_000);

    expect(numbers.read(2_000).successRate).toBe(0.75);
  });

  it('counts a dead letter when it falls into the bin, not before', () => {
    const { numbers, begin } = tell();
    begin('accept', 1_000);
    begin('drop', 1_000, { durationMs: 1_500 });

    expect(numbers.read(2_499)).toMatchObject({ dead: 0, successRate: 1 });
    expect(numbers.read(2_500)).toMatchObject({ dead: 1, successRate: 0.5 });
  });

  it('keeps every dead letter in the count, though the rate forgets them', () => {
    const { numbers, begin } = tell();
    begin('drop', 1_000);
    begin('drop', 2_000);
    begin('accept', 30_000);

    expect(numbers.read(30_000)).toMatchObject({ dead: 2, successRate: 1 });
  });

  it('gives the latency that 95 in 100 calls stay under, refused ones too', () => {
    const { numbers, begin } = tell();
    for (let ms = 1; ms <= 50; ms++) begin('accept', 1_000, { latencyMs: ms });
    for (let ms = 51; ms <= 100; ms++) {
      begin('bounce', 1_000, { latencyMs: ms });
    }

    expect(numbers.read(2_000).latencyMs).toBe(95);
  });

  it('leaves attempts without a call out of the latency', () => {
    const { numbers, begin } = tell();
    begin('accept', 1_000, { latencyMs: 400 });
    for (let i = 0; i < 100; i++) begin('toBarrier', 1_000);
    // A bounce on the way to somewhere else, whose answer was lost.
    begin('bounce', 1_000);

    expect(numbers.read(2_000).latencyMs).toBe(400);
  });

  it('counts a capsule as waiting from its way to the loop until it leaves', () => {
    const { numbers, begin } = tell();
    const waiting = () => numbers.read(5_000).waiting;
    begin('toLoop', 1_000, { key: 'a' });
    begin('toLoop', 1_000, { key: 'b' });
    begin('circle', 2_000, { key: 'a' });
    begin('circle', 3_000, { key: 'a' });
    expect(waiting()).toBe(2);

    begin('fromLoop', 4_000, { key: 'a' });
    expect(waiting()).toBe(1);
    numbers.end('b');
    expect(waiting()).toBe(0);
  });

  it('keeps the numbers of each endpoint apart', () => {
    const { numbers, begin } = tell();
    begin('accept', 1_000, { endpointId: 'kitchen', latencyMs: 100 });
    begin('accept', 1_000, { endpointId: 'accounts', latencyMs: 900 });
    begin('drop', 1_000, { endpointId: 'accounts' });
    begin('toLoop', 1_000, { endpointId: 'accounts', key: 'a' });

    const { kitchen, accounts } = numbers.readByEndpoint(2_000);
    expect(kitchen).toMatchObject({ successRate: 1, latencyMs: 100, dead: 0 });
    expect(accounts).toMatchObject({
      successRate: 0.5,
      latencyMs: 900,
      waiting: 1,
      dead: 1,
    });

    numbers.end('a');
    expect(numbers.readByEndpoint(2_000)['accounts']?.waiting).toBe(0);
  });

  it('can measure anew from a moment on, and still count the dead letters', () => {
    const { numbers, begin } = tell();
    begin('accept', 1_000, { latencyMs: 900 });
    begin('drop', 5_000);

    numbers.measureFrom(6_000);

    for (const read of [
      numbers.read(6_000),
      numbers.readByEndpoint(6_000)['kitchen'],
    ]) {
      expect(read).toEqual({
        deliveredPerSecond: 0,
        successRate: null,
        latencyMs: null,
        waiting: 0,
        dead: 1,
      });
    }
    // Over the 2 s since then, and not over the whole window.
    begin('accept', 7_000, { latencyMs: 100 });
    begin('accept', 8_000, { latencyMs: 100 });
    expect(numbers.read(8_000)).toMatchObject({
      deliveredPerSecond: 1,
      successRate: 1,
      latencyMs: 100,
    });
  });

  it('starts from nothing with another story', () => {
    const { numbers, begin } = tell();
    begin('accept', 1_000, { latencyMs: 100 });
    begin('drop', 1_000);
    begin('toLoop', 1_000);

    numbers.reset();

    expect(numbers.read(1_000)).toEqual(new StoryNumbers(WINDOW_MS).read(0));
    expect(numbers.readByEndpoint(1_000)).toEqual({});
  });
});
