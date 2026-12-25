import { capsuleKey, type VizEvent } from '../contract/viz-event.js';
import { Agenda } from '../simulator/agenda.js';
import {
  type CapsuleEvent,
  type CapsuleState,
  type Move,
  nextMoves,
} from './capsule-moves.js';

/** A way through one tube, and how long it takes. */
export interface Trip {
  /** The id of the tube. */
  tube: string;
  durationMs: number;
}

/**
 * The moves that have a way in the scene. Until step 4.7 there is no barrier. A
 * capsule goes there and back from the sorter, so without it the way is whole.
 */
export type DrawnMove = Exclude<Move, 'toBarrier' | 'turnBack'>;

/** The way of a move. Undefined for a tenant or endpoint not in the scene. */
export type Routes = (
  move: DrawnMove,
  delivery: Pick<CapsuleEvent, 'tenantId' | 'endpointId'>,
) => Trip | undefined;

export interface CapsuleLeg extends Trip {
  kind: DrawnMove;
  /** On the clock of the story, as `at` of an event is. */
  startMs: number;
}

/** What has to be drawn from now on. */
export interface JourneyListener {
  /** The capsule begins this leg. With its first one it appears. */
  begin(key: string, leg: CapsuleLeg): void;
  /** The capsule is gone. */
  end(key: string): void;
}

/** A capsule that is still under way, as far as the events have told. */
interface Traveller {
  /** When it has done everything it was told so far, and can go on. */
  readyMs: number;
  /** Where it is once it has done all that. */
  state: CapsuleState;
}

type Step = { key: string; leg: CapsuleLeg } | { key: string; leg: null };

/**
 * Turns the events of the story into journeys that take time.
 *
 * A delivery is usually over before its capsule has left the station. So an
 * event does not move a capsule. It adds legs to the end of its journey, which
 * ones is for `nextMoves` to say. A leg begins when the capsule has done the ones before. An event that comes later
 * than that begins its leg at once, and until then the capsule waits where its
 * last leg ended.
 */
export class Journeys {
  private readonly travellers = new Map<string, Traveller>();
  /** The legs that have not begun, of all capsules, by when they do. */
  private agenda = new Agenda<Step>();
  private lastSeq = -1;

  /** Can be replaced at any time. A leg that was planned stays as it is. */
  constructor(public routes: Routes) {}

  /** Takes the next events, in order. One it has already seen is ignored. */
  add(events: readonly VizEvent[]): void {
    for (const event of events) {
      if (event.seq <= this.lastSeq) continue;
      this.lastSeq = event.seq;
      if ('deliveryId' in event) this.take(event);
    }
  }

  /** Tells what has begun or ended up to `nowMs`, in order. */
  advance(nowMs: number, listener: JourneyListener): void {
    for (;;) {
      const due = this.agenda.takeDue(nowMs);
      if (due === undefined) return;
      const { key, leg } = due.item;
      if (leg === null) listener.end(key);
      else listener.begin(key, leg);
    }
  }

  /** Another story starts, from nothing. */
  reset(): void {
    this.travellers.clear();
    this.agenda = new Agenda();
    this.lastSeq = -1;
  }

  private take(event: CapsuleEvent): void {
    const key = capsuleKey(event);
    const known = this.travellers.get(key);
    const { state, moves } = nextMoves(known?.state, event);
    if (state === undefined) return;
    if (known === undefined && this.routes('inbound', event) === undefined) {
      return;
    }
    const traveller = known ?? { readyMs: event.at, state };
    traveller.state = state;
    this.travellers.set(key, traveller);

    for (const move of moves) {
      if (move === 'toBarrier' || move === 'turnBack') continue;
      const trip = this.routes(move, event);
      if (trip !== undefined) this.plan(key, traveller, move, trip, event.at);
    }
    if (state.place === 'gone') this.finish(key, traveller, event.at);
  }

  /** Adds a leg to the end of a journey. It begins at `atMs` or later. */
  private plan(
    key: string,
    traveller: Traveller,
    kind: DrawnMove,
    trip: Trip,
    atMs: number,
  ): void {
    const startMs = Math.max(traveller.readyMs, atMs);
    traveller.readyMs = startMs + trip.durationMs;
    this.agenda.add(startMs, { key, leg: { kind, startMs, ...trip } });
  }

  /** The journey ends when all of it is done. */
  private finish(key: string, traveller: Traveller, atMs: number): void {
    this.agenda.add(Math.max(traveller.readyMs, atMs), { key, leg: null });
    this.travellers.delete(key);
  }
}
