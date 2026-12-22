// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DEFAULT_CIRCUIT_BREAKER } from '../../../../libs/core/src/circuit-breaker.js';
import {
  CircuitBreaker,
  PLATFORM_BREAKER,
  SIMULATED_BREAKER,
} from './circuit-breaker.js';

const COOLDOWN = 5_000;

/** A breaker whose jitter is always at its middle, so cooldowns are exact. */
function setUp() {
  const changes: { state: string; openUntil?: number }[] = [];
  const breaker = new CircuitBreaker(
    SIMULATED_BREAKER,
    () => 0.5,
    (change) => changes.push(change),
  );
  const record = (now: number, results: string) => {
    for (const result of results) breaker.record(now, result === 's');
  };
  return { breaker, changes, record };
}

/** Lets the probe through at `now` and reports how it went. */
function probe(breaker: CircuitBreaker, now: number, ok: boolean) {
  const decision = breaker.allow(now);
  if (decision.kind !== 'probe') throw new Error(`got ${decision.kind}`);
  breaker.record(now, ok, decision.token);
}

describe('CircuitBreaker', () => {
  it("starts from the platform's own numbers", () => {
    expect(DEFAULT_CIRCUIT_BREAKER).toMatchObject(PLATFORM_BREAKER);
  });

  it('opens at the 10th call when half have failed, not before', () => {
    const { breaker, changes, record } = setUp();
    record(0, 'fffffssss');
    expect(changes).toEqual([]);
    expect(breaker.allow(0)).toEqual({ kind: 'allow' });

    record(0, 's');

    expect(changes).toEqual([{ state: 'open', openUntil: COOLDOWN }]);
  });

  it('stays closed while fewer than half fail', () => {
    const { changes, record } = setUp();
    record(0, 'ssssssssss');
    record(0, 'fffffffff');

    expect(changes).toEqual([]);
  });

  it('forgets results older than its window', () => {
    const { changes, record } = setUp();
    record(0, 'fffffffff');
    record(10_001, 'f');

    expect(changes).toEqual([]);
  });

  it('refuses calls while open, and says how long is left', () => {
    const { breaker, record } = setUp();
    record(0, 'ffffffffff');

    expect(breaker.allow(1_000)).toEqual({ kind: 'deny', retryAfterMs: 4_000 });
  });

  it('lets one probe through after the cooldown, and no other until it reports', () => {
    const { breaker, changes, record } = setUp();
    record(0, 'ffffffffff');

    expect(breaker.allow(COOLDOWN).kind).toBe('probe');
    expect(breaker.allow(COOLDOWN)).toEqual({ kind: 'deny', retryAfterMs: 0 });
    expect(changes.at(-1)).toEqual({ state: 'half_open' });
  });

  it('closes when the probe succeeds', () => {
    const { breaker, changes, record } = setUp();
    record(0, 'ffffffffff');
    probe(breaker, COOLDOWN, true);

    expect(changes.at(-1)).toEqual({ state: 'closed' });
    expect(breaker.allow(COOLDOWN)).toEqual({ kind: 'allow' });
    // A clean start: the old failures no longer count.
    record(COOLDOWN, 'f');
    expect(changes.at(-1)).toEqual({ state: 'closed' });
  });

  it('doubles the cooldown with each failed probe, up to its limit', () => {
    const { breaker, changes, record } = setUp();
    record(0, 'ffffffffff');
    const cooldowns: number[] = [];
    let now = COOLDOWN;
    for (let i = 0; i < 7; i++) {
      probe(breaker, now, false);
      const openUntil = changes.at(-1)?.openUntil ?? Number.NaN;
      cooldowns.push(openUntil - now);
      now = openUntil;
    }

    expect(cooldowns).toEqual([
      10_000, 20_000, 40_000, 80_000, 100_000, 100_000, 100_000,
    ]);
  });

  it('ignores a late result of a call made before it opened', () => {
    const { breaker, changes, record } = setUp();
    record(0, 'ffffffffff');
    record(100, 's');
    expect(breaker.allow(COOLDOWN).kind).toBe('probe');
    record(COOLDOWN, 's');

    expect(changes.at(-1)).toEqual({ state: 'half_open' });
  });
});
