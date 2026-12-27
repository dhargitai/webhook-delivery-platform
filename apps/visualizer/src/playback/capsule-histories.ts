import type {
  FailureReason,
  ParkReason,
  VizEvent,
} from '../contract/viz-event.js';
import type { CapsuleEvent } from '../engine/capsule-moves.js';
import type { JourneyListener } from '../engine/journeys.js';

/** How one attempt ended. Without a reason it succeeded. */
export interface AttemptLine {
  /** From 1. */
  attempt: number;
  reason?: FailureReason;
  /** Of the answer, if there was one. */
  status?: number;
  latencyMs: number;
}

/** What a capsule does now. Times are on the clock of the story. */
export type CapsuleNow =
  | { is: 'on its way'; attempt: number }
  /** Until it is known what comes next: the loop, or the bin. */
  | { is: 'failed'; attempt: number }
  /** `attempt` is the next one. */
  | {
      is: 'waiting';
      for: 'retry' | ParkReason;
      attempt: number;
      untilMs: number;
    }
  | { is: 'delivered'; attempt: number }
  | { is: 'dead'; attempts: number };

/** All that has happened to one capsule, as far as the scene has shown it. */
export interface CapsuleHistory {
  /** Undefined if its event was published too long ago. */
  eventType: string | undefined;
  tenantId: string;
  endpointId: string;
  attempts: readonly AttemptLine[];
  now: CapsuleNow;
}

/** How many published events it knows the type of: some 15 minutes of them. */
const TYPES_KEPT = 2_000;

/**
 * What has happened to each capsule that is on its way, so that one chosen late
 * has its whole story too. It hears of an event when the capsule has come to it
 * (`reached`), not when it happens: that is seconds earlier, and would tell the
 * ending first.
 */
export class CapsuleHistories
  implements
    Pick<JourneyListener, 'end'>,
    Required<Pick<JourneyListener, 'reached'>>
{
  /** A history is never changed, only replaced, so it can be compared. */
  private readonly histories = new Map<string, CapsuleHistory>();
  /** By event id. Only the event itself says of which type it is. */
  private readonly eventTypes = new Map<string, string>();
  /** The watched one, once it is gone. */
  private ended: string | null = null;
  private watchedKey: string | null = null;

  /** The key of the one that is looked at. It is kept after its end. */
  get watched(): string | null {
    return this.watchedKey;
  }

  set watched(key: string | null) {
    if (this.ended !== null && this.ended !== key) {
      this.histories.delete(this.ended);
      this.ended = null;
    }
    this.watchedKey = key;
  }

  of(key: string): CapsuleHistory | undefined {
    return this.histories.get(key);
  }

  add(events: readonly VizEvent[]): void {
    for (const event of events) {
      if (event.type !== 'event.published') continue;
      this.eventTypes.set(event.eventId, event.eventType);
      if (this.eventTypes.size <= TYPES_KEPT) continue;
      // A map keeps its order, so the first one is the oldest.
      const [oldest] = this.eventTypes.keys();
      if (oldest !== undefined) this.eventTypes.delete(oldest);
    }
  }

  reached(key: string, event: CapsuleEvent): void {
    const { eventId, tenantId, endpointId } = event;
    const before = this.histories.get(key) ?? {
      eventType: this.eventTypes.get(eventId),
      tenantId,
      endpointId,
      attempts: [],
      now: { is: 'on its way', attempt: 1 },
    };
    this.histories.set(key, { ...before, ...changeOf(before, event) });
  }

  end(key: string): void {
    if (key === this.watchedKey) this.ended = key;
    else this.histories.delete(key);
  }

  /** Another story starts, from nothing. */
  reset(): void {
    this.histories.clear();
    this.eventTypes.clear();
    this.ended = null;
    this.watchedKey = null;
  }
}

function changeOf(
  { attempts }: CapsuleHistory,
  event: CapsuleEvent,
): Partial<CapsuleHistory> {
  switch (event.type) {
    case 'delivery.created':
    case 'delivery.replayed':
      return {};
    case 'attempt.started':
      return { now: { is: 'on its way', attempt: event.attempt } };
    case 'attempt.succeeded': {
      const { attempt, status, latencyMs } = event;
      return {
        attempts: [...attempts, { attempt, status, latencyMs }],
        now: { is: 'delivered', attempt },
      };
    }
    case 'attempt.failed': {
      const { attempt, reason, status, latencyMs } = event;
      return {
        attempts: [...attempts, { attempt, reason, status, latencyMs }],
        now: { is: 'failed', attempt },
      };
    }
    case 'retry.scheduled':
      return {
        now: {
          is: 'waiting',
          for: 'retry',
          attempt: event.nextAttempt,
          untilMs: event.at + event.delayMs,
        },
      };
    case 'delivery.parked':
      return {
        now: {
          is: 'waiting',
          for: event.reason,
          // It has used up none, so it is still the one after the last.
          attempt: (attempts.at(-1)?.attempt ?? 0) + 1,
          untilMs: event.at + event.delayMs,
        },
      };
    case 'delivery.dead_lettered':
      return { now: { is: 'dead', attempts: event.attempts } };
  }
}
