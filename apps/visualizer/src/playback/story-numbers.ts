import type { CapsuleLeg, JourneyListener } from '../engine/journeys.js';

/** How the system is doing, as far as the capsules have shown it. */
export interface Numbers {
  /** Deliveries that got through, per second of the story. */
  deliveredPerSecond: number;
  /**
   * The share of finished deliveries that got through, from 0 to 1. One that is
   * still being tried has not finished. Null when none has, lately.
   */
  successRate: number | null;
  /** 95 in 100 calls took this long at most. Null without any call, lately. */
  latencyMs: number | null;
  /** In the loop, for a retry or for a circuit. */
  waiting: number;
  /** In the bin, since the story began. A replay takes nothing out of it. */
  dead: number;
}

/** Before anything has happened. */
export const NO_NUMBERS: Numbers = {
  deliveredPerSecond: 0,
  successRate: null,
  latencyMs: null,
  waiting: 0,
  dead: 0,
};

const PERCENTILE = 0.95;

/**
 * Keeps the numbers of the page, for all endpoints together and for each one. It
 * hears of the capsules and not of the events, which are seconds ahead: a number
 * must not tell what nobody has seen yet. It hears of every capsule, also of
 * those that are not drawn.
 *
 * The rates and the latency are about the last `windowMs` of the story, so that
 * they show an outage, and its end.
 */
export class StoryNumbers implements Pick<JourneyListener, 'begin' | 'end'> {
  private all: Tally;
  private readonly byEndpoint = new Map<string, Tally>();
  private sinceMs = 0;

  constructor(private readonly windowMs: number) {
    this.all = new Tally(windowMs, this.sinceMs);
  }

  begin(key: string, leg: CapsuleLeg): void {
    let own = this.byEndpoint.get(leg.endpointId);
    if (own === undefined) {
      own = new Tally(this.windowMs, this.sinceMs);
      this.byEndpoint.set(leg.endpointId, own);
    }
    this.all.begin(key, leg);
    own.begin(key, leg);
  }

  end(key: string): void {
    this.all.end(key);
    for (const own of this.byEndpoint.values()) own.end(key);
  }

  /** Another story starts, from nothing. */
  reset(): void {
    this.sinceMs = 0;
    this.all = new Tally(this.windowMs, this.sinceMs);
    this.byEndpoint.clear();
  }

  /**
   * The rates and the latency are about what happens from this moment of the
   * story on. What waits and what is dead is still there, and still counts.
   */
  measureFrom(nowMs: number): void {
    this.sinceMs = nowMs;
    for (const tally of [this.all, ...this.byEndpoint.values()]) {
      tally.sinceMs = nowMs;
    }
  }

  /** The numbers of all together at a moment of the story, in ms. */
  read(nowMs: number): Numbers {
    return this.all.read(nowMs);
  }

  /** By endpoint id. One that no capsule has set off for yet is missing. */
  readByEndpoint(nowMs: number): Record<string, Numbers> {
    return Object.fromEntries(
      [...this.byEndpoint].map(([id, own]) => [id, own.read(nowMs)]),
    );
  }
}

/** Older entries are dropped, so a long story does not fill the memory. */
class Tally {
  /** When each one went into its building. */
  private delivered: number[] = [];
  /** When each one falls into the bin, which can be in a moment from now. */
  private dropped: number[] = [];
  private calls: { atMs: number; latencyMs: number }[] = [];
  private readonly waiting = new Set<string>();
  /** All that were ever dropped, also those that `dropped` has forgotten. */
  private allDropped = 0;

  constructor(
    private readonly windowMs: number,
    /** Nothing before this moment is in the rates, in ms of the story. */
    public sinceMs: number,
  ) {}

  begin(
    key: string,
    { kind, startMs, durationMs, latencyMs }: CapsuleLeg,
  ): void {
    this.forget(startMs - this.windowMs);
    if (kind === 'toLoop' || kind === 'circle') this.waiting.add(key);
    else this.waiting.delete(key);

    if (latencyMs !== undefined) this.calls.push({ atMs: startMs, latencyMs });
    if (kind === 'accept') this.delivered.push(startMs);
    if (kind === 'drop') {
      this.dropped.push(startMs + durationMs);
      this.allDropped++;
    }
  }

  end(key: string): void {
    this.waiting.delete(key);
  }

  read(nowMs: number): Numbers {
    const isRecent = (atMs: number) =>
      atMs > nowMs - this.windowMs && atMs >= this.sinceMs && atMs <= nowMs;
    const delivered = this.delivered.filter(isRecent).length;
    const dead = this.dropped.filter(isRecent).length;
    const finished = delivered + dead;
    // While the time since then is shorter than the window, that is what it is
    // measured over, or it would start low.
    const seconds = Math.min(this.windowMs, nowMs - this.sinceMs) / 1_000;
    return {
      deliveredPerSecond: seconds > 0 ? delivered / seconds : 0,
      successRate: finished > 0 ? delivered / finished : null,
      latencyMs: percentile(
        this.calls
          .filter(({ atMs }) => isRecent(atMs))
          .map(({ latencyMs }) => latencyMs),
      ),
      waiting: this.waiting.size,
      dead:
        this.allDropped - this.dropped.filter((atMs) => atMs > nowMs).length,
    };
  }

  private forget(beforeMs: number): void {
    const isKept = (atMs: number) => atMs > beforeMs;
    // They are in order, so when the first one stays, all of them do.
    if (!isKept(this.delivered[0] ?? Infinity)) {
      this.delivered = this.delivered.filter(isKept);
    }
    if (!isKept(this.dropped[0] ?? Infinity)) {
      this.dropped = this.dropped.filter(isKept);
    }
    if (!isKept(this.calls[0]?.atMs ?? Infinity)) {
      this.calls = this.calls.filter(({ atMs }) => isKept(atMs));
    }
  }
}

/** The smallest value that is not under `PERCENTILE` of all of them. */
function percentile(values: number[]): number | null {
  const sorted = values.sort((a, b) => a - b);
  return sorted[Math.ceil(PERCENTILE * sorted.length) - 1] ?? null;
}
