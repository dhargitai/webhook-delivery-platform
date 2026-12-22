import { capsuleKey, type VizEvent } from '../contract/viz-event.js';

/** What has become of an endpoint's deliveries, each replay counted apart. */
export interface Counts {
  delivered: number;
  /** Failed at least once and not given up on, between or in attempts. */
  retrying: number;
  /** Put aside, without using up an attempt. */
  parked: number;
  /** Given up on. Never goes down: a replay takes nothing out of the queue. */
  dead: number;
}

export const NO_COUNTS: Readonly<Counts> = {
  delivered: 0,
  retrying: 0,
  parked: 0,
  dead: 0,
};

/**
 * Keeps the counts from the events alone, so that it works for any source.
 * It remembers only deliveries that are retrying or parked: one that ended is
 * just a number, so a long story does not fill the memory.
 */
export class EndpointCounts {
  private readonly counts = new Map<string, Counts>();
  private readonly waiting = new Map<string, 'retrying' | 'parked'>();
  private lastSeq = -1;

  /** Takes the next events, in order. One it has already seen is ignored. */
  add(events: readonly VizEvent[]): void {
    for (const event of events) {
      if (event.seq <= this.lastSeq) continue;
      this.lastSeq = event.seq;
      this.count(event);
    }
  }

  /** The counts by endpoint id; an endpoint with no deliveries yet is missing. */
  snapshot(): Record<string, Counts> {
    return Object.fromEntries(
      [...this.counts].map(([endpointId, counts]) => [
        endpointId,
        { ...counts },
      ]),
    );
  }

  private count(event: VizEvent): void {
    if (!('deliveryId' in event)) return;
    const key = capsuleKey(event);
    const counts = this.countsOf(event.endpointId);

    const moveTo = (next: 'retrying' | 'parked' | undefined) => {
      const before = this.waiting.get(key);
      if (before !== undefined) counts[before]--;
      if (next === undefined) {
        this.waiting.delete(key);
      } else {
        counts[next]++;
        this.waiting.set(key, next);
      }
    };

    switch (event.type) {
      case 'attempt.started':
        moveTo(event.attempt > 1 ? 'retrying' : undefined);
        return;
      case 'retry.scheduled':
        moveTo('retrying');
        return;
      case 'delivery.parked':
        moveTo('parked');
        return;
      case 'attempt.succeeded':
        moveTo(undefined);
        counts.delivered++;
        return;
      case 'delivery.dead_lettered':
        moveTo(undefined);
        counts.dead++;
        return;
      // A failed attempt is followed at once by a retry or the end.
      case 'attempt.failed':
      case 'delivery.created':
      case 'delivery.replayed':
        return;
    }
  }

  private countsOf(endpointId: string): Counts {
    let counts = this.counts.get(endpointId);
    if (counts === undefined) {
      counts = { ...NO_COUNTS };
      this.counts.set(endpointId, counts);
    }
    return counts;
  }
}
