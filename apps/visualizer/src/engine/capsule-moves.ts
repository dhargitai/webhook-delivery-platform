import type { VizEvent } from '../contract/viz-event.js';

/** The events that are about one capsule. */
export type CapsuleEvent = Extract<VizEvent, { deliveryId: string }>;

/**
 * - `inbound`: from the station to the sorter.
 * - `deliver`: from the sorter to the hatch, where it stays for the answer.
 * - `accept`: into the building.
 * - `bounce`: refused, from the hatch back to the sorter.
 * - `toBarrier`: from the sorter to the closed barrier before the hatch.
 * - `turnBack`: from the barrier to the sorter. Nothing was hit.
 * - `toLoop` and `fromLoop`: between the sorter and the loop, where it circles
 *   until the next move.
 * - `drop`: from the sorter into the bin.
 */
export type Move =
  | 'inbound'
  | 'deliver'
  | 'accept'
  | 'bounce'
  | 'toBarrier'
  | 'turnBack'
  | 'toLoop'
  | 'fromLoop'
  | 'drop';

/** Where a capsule can be between two events. */
type Stop = 'sorter' | 'hatch' | 'loop';

export interface CapsuleState {
  /** `gone` is in a building or in the bin. */
  place: Stop | 'gone';
  /** How many attempts it has used up, which is how tired it looks. */
  failures: number;
  /** Whether it has been at the barrier: it goes there only once. */
  turnedBack: boolean;
  /** How far it has come, to tell news from what is late or repeated. */
  progress: number;
}

export interface NextMoves {
  /** Undefined as long as its start is not known. */
  state: CapsuleState | undefined;
  /** What it does now, in this order. Each begins where the last one ended. */
  moves: readonly Move[];
}

/**
 * What an event makes a capsule do. Pure: the state and the event decide
 * everything, so it knows nothing of time. A move that cannot begin yet is for
 * the caller to queue.
 *
 * Each event needs the capsule to be at a certain stop and does one thing
 * there. A capsule that is somewhere else goes there first. So an event that
 * was lost needs no case of its own: the way to the next one makes up for it.
 *
 * With `isHidden` an attempt is not shown: the capsule stays in the loop, and only
 * counts it.
 */
export function nextMoves(
  state: CapsuleState | undefined,
  event: CapsuleEvent,
  isHidden = false,
): NextMoves {
  if (state === undefined) {
    if (event.type !== 'delivery.created') return { state, moves: [] };
    return {
      state: { place: 'sorter', failures: 0, turnedBack: false, progress: 0 },
      moves: ['inbound'],
    };
  }
  const { place } = state;
  if (place === 'gone') return { state, moves: [] };

  switch (event.type) {
    case 'delivery.created':
    // The `delivery.created` that follows starts a capsule of its own.
    case 'delivery.replayed':
      return { state, moves: [] };

    // The two ends count however late they are. A worker that dies after it
    // logged a failure makes the same attempt again, and that one can succeed.
    case 'attempt.succeeded':
      return {
        state: { ...state, place: 'gone' },
        moves: [...way(place, 'hatch'), 'accept'],
      };
    case 'delivery.dead_lettered':
      return {
        state: { ...state, place: 'gone', failures: event.attempts },
        moves: [...way(place, 'sorter'), 'drop'],
      };

    // Says nothing about its attempt, so a repeated one cannot be told from a
    // new one. It does not matter: both only mean that it waits in the loop.
    case 'delivery.parked':
      return stopped(state, place);

    case 'attempt.started':
    case 'attempt.failed':
    case 'retry.scheduled': {
      const progress = progressOf(event);
      if (progress <= state.progress) return { state, moves: [] };
      if (isHidden && place === 'loop' && event.type !== 'retry.scheduled') {
        const failures =
          event.type === 'attempt.failed' ? event.attempt : state.failures;
        return { state: { ...state, progress, failures }, moves: [] };
      }
      return reached({ ...state, progress }, place, event);
    }
  }
}

type AttemptEvent = Extract<
  CapsuleEvent,
  { type: 'attempt.started' | 'attempt.failed' | 'retry.scheduled' }
>;

/** What an event does that is news to the capsule. */
function reached(
  state: CapsuleState,
  place: Stop,
  event: AttemptEvent,
): NextMoves {
  switch (event.type) {
    case 'attempt.started':
      return {
        state: { ...state, place: 'hatch' },
        // Always anew from the sorter, also if it is still at the hatch.
        moves: [...way(place, 'sorter'), 'deliver'],
      };
    case 'attempt.failed': {
      const failed = { ...state, failures: event.attempt };
      if (event.reason === 'circuit_open') return stopped(failed, place);
      return {
        state: { ...failed, place: 'sorter' },
        moves: [...way(place, 'hatch'), 'bounce'],
      };
    }
    case 'retry.scheduled':
      return {
        state: { ...state, place: 'loop', failures: event.nextAttempt - 1 },
        moves: way(place, 'loop'),
      };
  }
}

/**
 * The circuit is open, or the endpoint is busy, so nothing was sent. The first
 * time, the capsule finds that out at the barrier. After that it only waits:
 * in an outage this happens many times a second.
 */
function stopped(state: CapsuleState, place: Stop): NextMoves {
  return {
    state: { ...state, place: 'loop', turnedBack: true },
    moves: state.turnedBack
      ? way(place, 'loop')
      : [...way(place, 'sorter'), 'toBarrier', 'turnBack', 'toLoop'],
  };
}

/** From one stop to another. All tubes meet in the sorter. */
function way(from: Stop, to: Stop): Move[] {
  if (from === to) return [];
  const moves: Move[] = [];
  if (from === 'hatch') moves.push('bounce');
  if (from === 'loop') moves.push('fromLoop');
  if (to === 'hatch') moves.push('deliver');
  if (to === 'loop') moves.push('toLoop');
  return moves;
}

/**
 * Puts the events of a delivery in one order: each attempt starts, then fails,
 * and then its retry is scheduled. That makes three steps per attempt.
 */
function progressOf(event: AttemptEvent): number {
  switch (event.type) {
    case 'attempt.started':
      return event.attempt * 3;
    case 'attempt.failed':
      return event.attempt * 3 + 1;
    case 'retry.scheduled':
      return (event.nextAttempt - 1) * 3 + 2;
  }
}
