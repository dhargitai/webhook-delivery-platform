import { capsuleKey, type VizEvent } from '../contract/viz-event.js';
import { Agenda } from '../simulator/agenda.js';

/** A way through one tube, and how long it takes. */
export interface Trip {
  /** The id of the tube. */
  tube: string;
  durationMs: number;
}

/** The ways there are. Undefined for a tenant or endpoint not in the scene. */
export interface Routes {
  toSorter: (tenantId: string) => Trip | undefined;
  toHatch: (endpointId: string) => Trip | undefined;
  /** How long a building takes to swallow a capsule. */
  acceptMs: number;
}

/**
 * - `inbound`: from the station to the sorter.
 * - `deliver`: on to the building. It stays at the hatch until the answer.
 * - `accept`: into the building.
 */
export type LegKind = 'inbound' | 'deliver' | 'accept';

export interface CapsuleLeg extends Trip {
  kind: LegKind;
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
  /** The way it took to the hatch, once an attempt has started. */
  toHatch?: Trip;
}

type Step = { key: string; leg: CapsuleLeg } | { key: string; leg: null };

/**
 * Turns the events of the story into journeys that take time.
 *
 * A delivery is usually over before its capsule has left the station. So an
 * event does not move a capsule. It adds a leg to the end of its journey, which
 * begins when the capsule has done the ones before. An event that comes later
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
      this.take(event);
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

  private take(event: VizEvent): void {
    switch (event.type) {
      case 'delivery.created': {
        const key = capsuleKey(event);
        const trip = this.routes.toSorter(event.tenantId);
        if (trip === undefined || this.travellers.has(key)) return;
        const traveller = { readyMs: event.at };
        this.travellers.set(key, traveller);
        this.plan(key, traveller, 'inbound', trip, event.at);
        return;
      }
      case 'attempt.started': {
        const key = capsuleKey(event);
        const traveller = this.travellers.get(key);
        const trip = this.routes.toHatch(event.endpointId);
        if (traveller === undefined || trip === undefined) return;
        traveller.toHatch = trip;
        this.plan(key, traveller, 'deliver', trip, event.at);
        return;
      }
      case 'attempt.succeeded': {
        const key = capsuleKey(event);
        const traveller = this.travellers.get(key);
        if (traveller === undefined) return;
        if (traveller.toHatch !== undefined) {
          const { tube } = traveller.toHatch;
          const trip = { tube, durationMs: this.routes.acceptMs };
          this.plan(key, traveller, 'accept', trip, event.at);
        }
        this.finish(key, traveller, event.at);
        return;
      }
      case 'attempt.failed': {
        // Until stage 4 shows what a failure looks like, it ends the journey.
        const key = capsuleKey(event);
        const traveller = this.travellers.get(key);
        if (traveller !== undefined) this.finish(key, traveller, event.at);
        return;
      }
      default:
        return;
    }
  }

  /** Adds a leg to the end of a journey. It begins at `atMs` or later. */
  private plan(
    key: string,
    traveller: Traveller,
    kind: LegKind,
    trip: Trip,
    atMs: number,
  ): void {
    const startMs = Math.max(traveller.readyMs, atMs);
    traveller.readyMs = startMs + trip.durationMs;
    this.agenda.add(startMs, { key, leg: { kind, startMs, ...trip } });
  }

  /** The journey ends when all of it is done. Later events find nobody. */
  private finish(key: string, traveller: Traveller, atMs: number): void {
    this.agenda.add(Math.max(traveller.readyMs, atMs), { key, leg: null });
    this.travellers.delete(key);
  }
}
