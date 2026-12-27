import type { CircuitState } from '../contract/viz-event.js';
import type { Random } from './random.js';

export interface BreakerOptions {
  /** Only calls that ended within this many ms count. */
  windowMs: number;
  /** It never opens on fewer calls than this, however many fail. */
  minSamples: number;
  /** It opens once this share of them failed. */
  failureRate: number;
  /** The first cooldown; it doubles with each failed probe. */
  baseCooldownMs: number;
  /** How many times it may double. */
  maxLevel: number;
  maxCooldownMs: number;
  /** Each cooldown is spread by up to this share either way. */
  jitter: number;
}

/**
 * The platform's numbers (`DEFAULT_CIRCUIT_BREAKER` in `@wdp/core`), copied
 * because that module needs Node and Redis. A spec compares the two.
 */
export const PLATFORM_BREAKER: BreakerOptions = {
  windowMs: 60_000,
  minSamples: 20,
  failureRate: 0.5,
  baseCooldownMs: 30_000,
  maxLevel: 5,
  maxCooldownMs: 600_000,
  jitter: 0.2,
};

/**
 * How many times faster than production the breaker runs. Far less than the
 * retries: at their 2000 a 30 s cooldown would be over in 15 ms, unseen.
 */
export const BREAKER_TIME_SCALE = 6;

export const SIMULATED_BREAKER: BreakerOptions = {
  ...PLATFORM_BREAKER,
  windowMs: PLATFORM_BREAKER.windowMs / BREAKER_TIME_SCALE,
  baseCooldownMs: PLATFORM_BREAKER.baseCooldownMs / BREAKER_TIME_SCALE,
  maxCooldownMs: PLATFORM_BREAKER.maxCooldownMs / BREAKER_TIME_SCALE,
  // Not a time: the simulated traffic is too light to bring 20 calls to a
  // quiet endpoint within the window.
  minSamples: 10,
};

export type BreakerDecision =
  | { kind: 'allow' }
  /** Not now. `retryAfterMs` is what is left of the cooldown, 0 once over. */
  | { kind: 'deny'; retryAfterMs: number }
  /** Call it, as the one test of the endpoint; pass the token to `record`. */
  | { kind: 'probe'; token: number };

export interface CircuitChange {
  state: CircuitState;
  /** When the cooldown ends, for an open circuit. */
  openUntil?: number;
}

/**
 * One endpoint's circuit, following the rules of the platform's, which lives in
 * Redis scripts. Like the simulator it reads no clock: the caller passes the
 * moment in.
 *
 * Two of the platform's rules are left out because nothing here can need them:
 * a probe never dies without reporting, and an open circuit never goes unasked
 * for long enough to be forgotten.
 */
export class CircuitBreaker {
  private state: CircuitState = 'closed';
  /** The window's calls, oldest first; kept only while closed. */
  private samples: { at: number; ok: boolean }[] = [];
  private openUntil = 0;
  /** How many times the cooldown has doubled. */
  private level = 0;
  /** The probe under way, if any. */
  private probe: number | null = null;
  private probeCount = 0;

  constructor(
    private readonly options: BreakerOptions,
    private readonly random: Random,
    private readonly onChange: (change: CircuitChange) => void,
  ) {}

  /** Whether a delivery may call the endpoint now. */
  allow(now: number): BreakerDecision {
    if (this.state === 'closed') return { kind: 'allow' };
    if (this.state === 'open') {
      if (now < this.openUntil) {
        return { kind: 'deny', retryAfterMs: this.openUntil - now };
      }
      // No timer ends a cooldown: the first delivery to ask after it does.
      this.state = 'half_open';
      this.onChange({ state: 'half_open' });
    }
    if (this.probe !== null) return { kind: 'deny', retryAfterMs: 0 };
    this.probe = ++this.probeCount;
    return { kind: 'probe', token: this.probe };
  }

  /**
   * Takes the result of a call. While open or half-open only the probe's
   * counts: any other is from a call made before the circuit opened.
   */
  record(now: number, ok: boolean, token?: number): void {
    if (this.state === 'closed') {
      this.addSample(now, ok);
      return;
    }
    if (this.state === 'open' || token !== this.probe) return;
    this.probe = null;
    if (ok) {
      this.state = 'closed';
      this.level = 0;
      this.onChange({ state: 'closed' });
    } else {
      this.open(now, Math.min(this.level + 1, this.options.maxLevel));
    }
  }

  private addSample(now: number, ok: boolean): void {
    const { windowMs, minSamples, failureRate } = this.options;
    this.samples.push({ at: now, ok });
    this.samples = this.samples.filter(({ at }) => at >= now - windowMs);
    const failures = this.samples.filter((sample) => !sample.ok).length;
    if (
      this.samples.length >= minSamples &&
      failures >= failureRate * this.samples.length
    ) {
      this.open(now, 0);
    }
  }

  private open(now: number, level: number): void {
    const { baseCooldownMs, maxCooldownMs, jitter } = this.options;
    // The limit applies before the jitter, so the longest cooldowns still
    // spread out.
    const cooldown = Math.min(baseCooldownMs * 2 ** level, maxCooldownMs);
    const spread = 1 - jitter + 2 * jitter * this.random();
    this.state = 'open';
    this.level = level;
    this.openUntil = now + Math.floor(cooldown * spread);
    this.samples = [];
    this.onChange({ state: 'open', openUntil: this.openUntil });
  }
}
