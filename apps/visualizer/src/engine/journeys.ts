import {
  capsuleKey,
  type CircuitState,
  type VizEvent,
} from '../contract/viz-event.js';
import { Agenda } from '../simulator/agenda.js';
import { type Look, statusAfter } from './capsule-look.js';
import {
  type CapsuleEvent,
  type CapsuleState,
  type Move,
  nextMoves,
} from './capsule-moves.js';

/** A way through a tube, or a part of it, and how long it takes. */
export interface Trip {
  /** The id of the tube. */
  tube: string;
  /** Shares of its length. Backwards when `from` is the larger one. */
  from: number;
  to: number;
  durationMs: number;
}

/**
 * Two of these come from no event alone. `moveUp` is what the others do when a
 * capsule leaves the line that they wait in. `circle` is how it waits in the
 * loop, and its way is once round.
 */
export type DrawnMove = Move | 'moveUp' | 'circle';

/** Places in the line at a hatch. The first one, right at it, is 0. */
export interface Places {
  /** Where it waited until now, if it did. */
  from: number;
  /** Where it will wait, if it does. */
  to: number;
}

type Delivery = Pick<CapsuleEvent, 'tenantId' | 'endpointId'>;

/** The way of a move. Undefined for a tenant or endpoint not in the scene. */
export type Routes = (
  move: DrawnMove,
  delivery: Delivery,
  places: Places,
) => Trip | undefined;

/** Who is still on the way to the barrier of a building. */
export interface Traffic {
  /** A capsule that has to get through, because its call was made. */
  calling: boolean;
  /** One that has to stop there. */
  stopping: boolean;
}

/** The same as it is counted, for one kind of capsule. */
interface Expected {
  /** Those that were told of and have not left the sorter. */
  waiting: number;
  /** When the last one that left is past the barrier, or has stopped there. */
  untilMs: number;
}

/**
 * The share of its flight after which a capsule is past the barrier for sure.
 * It needs a little less than its share of the way, since it slows down later.
 */
const PASSED = 0.6;

export interface CapsuleLeg extends Trip {
  kind: DrawnMove;
  /** On the clock of the story, as `at` of an event is. */
  startMs: number;
  look: Look;
  /** Where its delivery goes. */
  endpointId: string;
  /** How long the call took, on the leg that shows its answer. */
  latencyMs?: number;
}

/** What has to be drawn from now on. */
export interface JourneyListener {
  /** The capsule begins this leg. With its first one it appears. */
  begin(key: string, leg: CapsuleLeg): void;
  /** The capsule is gone. */
  end(key: string): void;
  /**
   * The capsule has come to where this event is to be seen. Each one is told once,
   * also one that moves nothing. Just before the leg that shows it begins.
   */
  reached?(key: string, event: CapsuleEvent): void;
  /** The circuit of a building changes, together with a capsule. */
  circuit(endpointId: string, state: CircuitState): void;
}

interface CircuitChange {
  endpointId: string;
  state: CircuitState;
  /** Of its event: a change that comes on screen late must not undo a newer. */
  seq: number;
}

interface Todo {
  move: DrawnMove | 'end';
  /** When it was told. */
  atMs: number;
  /** How the capsule looks from then on. */
  look: Look;
  /** What this does to the circuit, as it begins. */
  circuit?: CircuitChange;
  /** When its wait in the loop is over, for `circle`. */
  untilMs?: number;
  /** How long the call took that this is the answer to. */
  latencyMs?: number;
  /** What is to be seen as it begins. */
  events?: CapsuleEvent[];
}

/** Where capsules enter and leave the loop, in laps. */
const WAY_IN = 0;
const WAY_OUT = 0.5;

/** How many times its usual speed it circles at most, when it is late. */
const HURRY = 1.5;

interface Traveller {
  key: string;
  delivery: Delivery;
  /** Where it is once it has done everything it was told so far. */
  state: CapsuleState;
  /** As it is now, while what it was told may be further. */
  look: Look;
  /** What it was told and has not begun. */
  todo: Todo[];
  /** Events that led to nothing to do. The next thing it does tells them. */
  untold: CapsuleEvent[];
  /** When its last leg ends, or ended. */
  freeMs: number;
  /** The line it is in, from when it sets off for the hatch. */
  line?: Traveller[];
  /** Its place in the line. When others have left, it is due to move up. */
  place: number;
  /** When the last one before it left the line. */
  gapMs: number;
  /** Where in the loop its last leg ends, if it is there. */
  lap?: typeof WAY_IN | typeof WAY_OUT;
  /** When it does the next thing, as the agenda has it. */
  dueMs?: number;
}

/**
 * Turns the events of the story into journeys that take time.
 *
 * A delivery is usually over before its capsule has left the station. So an
 * event does not move a capsule. It adds moves to the end of what the capsule
 * still has to do, and which ones is for `nextMoves` to say. The next one
 * begins when the last one is done, or when its event happens, if that is
 * later. Until then the capsule waits where it is.
 *
 * An endpoint is called for several deliveries at once, so several capsules can
 * wait at one hatch. They stand in line, in the order they set off. But the
 * answers come in any order: whoever gets one leaves, from wherever it stands,
 * and the ones behind it move up. This is why no leg is worked out before it
 * begins: where it starts depends on who has left by then.
 */
export class Journeys {
  /** The ones that events can still reach. */
  private readonly travellers = new Map<string, Traveller>();
  /** Who waits at which hatch, or is on the way there, by endpoint. */
  private readonly lines = new Map<string, Traveller[]>();
  /** Who is expected at each barrier, by move and endpoint. */
  private readonly expected = new Map<string, Expected>();
  /** The last answer of each building, which may have changed its circuit. */
  private readonly answers = new Map<string, Todo>();
  /** The buildings whose next call is a test. */
  private readonly tests = new Map<string, CircuitChange>();
  /** Changes without a capsule to go with. */
  private loose: CircuitChange[] = [];
  /** By building, the change that was shown last. */
  private readonly shownSeq = new Map<string, number>();
  /** When each capsule has something to do next. */
  private agenda = new Agenda<Traveller>();
  private lastSeq = -1;

  /** Which attempts are not shown. Can be replaced at any time, too. */
  isHidden: (event: CapsuleEvent) => boolean = () => false;

  /** Can be replaced at any time. A leg that has begun stays as it is. */
  constructor(public routes: Routes) {}

  /** Takes the next events, in order. One it has already seen is ignored. */
  add(events: readonly VizEvent[]): void {
    for (const event of events) {
      if (event.seq <= this.lastSeq) continue;
      this.lastSeq = event.seq;
      if ('deliveryId' in event) this.take(event);
      if (event.type === 'circuit.changed') this.takeCircuit(event);
    }
  }

  /** Tells what has begun or ended up to `nowMs`, in order. */
  advance(nowMs: number, listener: JourneyListener): void {
    for (const change of this.loose) this.show(change, listener);
    this.loose = [];
    for (;;) {
      const next = this.agenda.takeDue(nowMs);
      if (next === undefined) return;
      const { at, item: traveller } = next;
      // Its plans have changed since: there is another entry for it.
      if (traveller.dueMs !== at) continue;
      traveller.dueMs = undefined;
      this.goOn(traveller, at, listener);
      this.schedule(traveller);
    }
  }

  /** Another story starts, from nothing. */
  reset(): void {
    this.travellers.clear();
    this.lines.clear();
    this.expected.clear();
    this.answers.clear();
    this.tests.clear();
    this.loose = [];
    this.shownSeq.clear();
    this.agenda = new Agenda();
    this.lastSeq = -1;
  }

  traffic(endpointId: string, nowMs: number): Traffic {
    const isExpected = (move: DrawnMove): boolean => {
      const { waiting, untilMs } = this.expectedOf(move, endpointId);
      return waiting > 0 || nowMs < untilMs;
    };
    return {
      calling: isExpected('deliver'),
      stopping: isExpected('toBarrier'),
    };
  }

  private expectedOf(move: DrawnMove, endpointId: string): Expected {
    const key = `${move} ${endpointId}`;
    let expected = this.expected.get(key);
    if (expected === undefined) {
      expected = { waiting: 0, untilMs: -Infinity };
      this.expected.set(key, expected);
    }
    return expected;
  }

  /**
   * A circuit changes on screen when the capsule that caused it gets there, not
   * when the event comes, which is seconds earlier. It opens or closes with the
   * answer to a call, told just before. It is half open when it lets a test
   * through, and that call is told next.
   */
  private takeCircuit({
    endpointId,
    state,
    seq,
    at,
  }: Extract<VizEvent, { type: 'circuit.changed' }>): void {
    const change = { endpointId, state, seq };
    if (state === 'half_open') {
      this.tests.set(endpointId, change);
      return;
    }
    const answer = this.answers.get(endpointId);
    if (answer?.atMs === at) answer.circuit = change;
    else this.loose.push(change);
  }

  private show(
    { endpointId, state, seq }: CircuitChange,
    listener: JourneyListener,
  ): void {
    if (seq <= (this.shownSeq.get(endpointId) ?? -1)) return;
    this.shownSeq.set(endpointId, seq);
    listener.circuit(endpointId, state);
  }

  private take(event: CapsuleEvent): void {
    const key = capsuleKey(event);
    const known = this.travellers.get(key);
    const { state, moves } = nextMoves(
      known?.state,
      event,
      this.isHidden(event),
    );
    if (state === undefined) return;
    if (known === undefined && !this.hasWay('inbound', event)) return;

    const { at: atMs, tenantId, endpointId } = event;
    const test =
      event.type === 'attempt.started' ? this.tests.get(endpointId) : undefined;
    if (test !== undefined) this.tests.delete(endpointId);
    const look: Look = {
      status: test === undefined ? statusAfter(event) : 'capsuleTest',
      failures: state.failures,
    };
    const traveller: Traveller = known ?? {
      key,
      look,
      delivery: { tenantId, endpointId },
      state,
      todo: [],
      untold: [],
      freeMs: atMs,
      place: 0,
      gapMs: atMs,
    };
    // A late or repeated event leaves the state as it was.
    const isNews = known === undefined || state !== known.state;
    traveller.state = state;
    this.travellers.set(key, traveller);
    const planned = traveller.todo.length;

    let circuit = test;
    for (const move of moves) {
      if (!this.hasWay(move, event)) continue;
      const todo: Todo = { move, atMs, look, circuit };
      circuit = undefined;
      traveller.todo.push(todo);
      if (move === 'accept' || move === 'bounce') {
        todo.latencyMs = latencyOf(event);
        this.answers.set(endpointId, todo);
      }
      if (move === 'deliver' || move === 'toBarrier') {
        this.expectedOf(move, endpointId).waiting++;
      }
    }
    if (circuit !== undefined) this.loose.push(circuit);
    if (
      state.place === 'loop' &&
      (event.type === 'retry.scheduled' || event.type === 'delivery.parked')
    ) {
      const untilMs = atMs + event.delayMs;
      traveller.todo.push({ move: 'circle', atMs, look, untilMs });
    }
    if (state.place === 'gone') {
      traveller.todo.push({ move: 'end', atMs, look });
      // It still has its way to go, but later events find nobody.
      this.travellers.delete(key);
    }
    if (isNews) {
      tellWith(traveller, traveller.todo.slice(planned), event);
    }
    this.schedule(traveller);
  }

  private hasWay(move: DrawnMove, delivery: Delivery): boolean {
    return this.routes(move, delivery, { from: 0, to: 0 }) !== undefined;
  }

  /** Puts it on the agenda for the next thing it can do, if there is any. */
  private schedule(traveller: Traveller): void {
    const dueMs = this.nextDue(traveller);
    if (dueMs === traveller.dueMs) return;
    traveller.dueMs = dueMs;
    if (dueMs !== undefined) this.agenda.add(dueMs, traveller);
  }

  private nextDue(traveller: Traveller): number | undefined {
    const { todo, line, place, lap, freeMs, gapMs } = traveller;
    const [next] = todo;
    // One that is about to leave does not move up first.
    if (next !== undefined) return Math.max(freeMs, next.atMs);
    if (line !== undefined && line.indexOf(traveller) < place) {
      return Math.max(freeMs, gapMs);
    }
    // There is no standing still in the loop.
    if (lap !== undefined) return freeMs;
    return undefined;
  }

  /** Does the next thing, which is due now. */
  private goOn(
    traveller: Traveller,
    nowMs: number,
    listener: JourneyListener,
  ): void {
    const { key, place: from, line, lap, todo } = traveller;
    if (lap !== undefined) {
      const [next] = todo;
      // From the way in, the only way to anywhere else is round to the way out.
      if (next === undefined || next.move === 'circle' || lap === WAY_IN) {
        this.circle(traveller, lap, nowMs, listener);
        return;
      }
    }
    const { move, look, circuit, latencyMs, events }: Omit<Todo, 'atMs'> =
      todo.shift() ?? {
        move: 'moveUp',
        look: traveller.look,
      };
    traveller.look = look;
    if (circuit !== undefined) this.show(circuit, listener);
    tell(key, events, listener);
    if (move === 'end') {
      listener.end(key);
      return;
    }
    if (move === 'moveUp') {
      traveller.place = line?.indexOf(traveller) ?? 0;
    } else {
      this.leaveLine(traveller, nowMs);
      if (move === 'deliver') this.joinLine(traveller, nowMs);
    }

    const places = { from, to: traveller.place };
    const trip = this.routes(move, traveller.delivery, places);
    if (trip === undefined) return;
    traveller.lap = move === 'toLoop' ? WAY_IN : undefined;
    traveller.freeMs = nowMs + trip.durationMs;
    if (move === 'deliver' || move === 'toBarrier') {
      const share = move === 'deliver' ? PASSED : 1;
      const untilMs = nowMs + trip.durationMs * share;
      const expected = this.expectedOf(move, traveller.delivery.endpointId);
      expected.waiting--;
      expected.untilMs = Math.max(expected.untilMs, untilMs);
    }
    const { endpointId } = traveller.delivery;
    listener.begin(key, {
      kind: move,
      startMs: nowMs,
      look,
      endpointId,
      latencyMs,
      ...trip,
    });
  }

  /**
   * Waits in the loop. How long is known from the start, so it takes the number
   * of laps that fits best, and a speed at which it gets to the way out just
   * when the wait is over. The speed is the usual one, a little more or less.
   */
  private circle(
    traveller: Traveller,
    lap: number,
    nowMs: number,
    listener: JourneyListener,
  ): void {
    const { key, delivery, todo } = traveller;
    const round = this.routes('circle', delivery, { from: 0, to: 0 });
    if (round === undefined) {
      traveller.lap = undefined;
      return;
    }
    const lapMs = round.durationMs;
    const toWayOut = WAY_OUT - lap;
    let laps: number;
    if (todo.length === 0) {
      // Its wait is over, but the news is late: once more round.
      laps = toWayOut || 1;
      traveller.freeMs = nowMs + laps * lapMs;
    } else {
      const wait = todo[0]?.move === 'circle' ? todo.shift() : undefined;
      if (wait !== undefined) traveller.look = wait.look;
      tell(key, wait?.events, listener);
      const leftMs = Math.max(0, (wait?.untilMs ?? nowMs) - nowMs);
      laps = toWayOut + Math.max(0, Math.round(leftMs / lapMs - toWayOut));
      traveller.freeMs = nowMs + Math.max(leftMs, (laps * lapMs) / HURRY);
    }
    traveller.lap = WAY_OUT;
    if (laps === 0) return;
    listener.begin(key, {
      kind: 'circle',
      startMs: nowMs,
      look: traveller.look,
      endpointId: delivery.endpointId,
      tube: round.tube,
      from: lap,
      to: lap + laps,
      durationMs: traveller.freeMs - nowMs,
    });
  }

  /** Goes to the end of the line at its hatch. */
  private joinLine(traveller: Traveller, nowMs: number): void {
    const { delivery } = traveller;
    const line = this.lines.get(delivery.endpointId) ?? [];
    this.lines.set(delivery.endpointId, line);
    const trip = this.routes('deliver', delivery, { from: 0, to: 0 });
    const arrivalMs = nowMs + (trip?.durationMs ?? 0);
    // Whoever already has an answer and is gone by then takes up no place.
    // Without this, capsules would stop short at buildings that are quick.
    traveller.place = line.filter(
      ({ freeMs, todo: [next] }) =>
        next === undefined || Math.max(freeMs, next.atMs) > arrivalMs,
    ).length;
    line.push(traveller);
    traveller.line = line;
  }

  /** Leaves the line, if it is in one, and lets the ones behind it move up. */
  private leaveLine(traveller: Traveller, nowMs: number): void {
    const { line } = traveller;
    if (line === undefined) return;
    const index = line.indexOf(traveller);
    line.splice(index, 1);
    traveller.line = undefined;
    traveller.place = 0;
    for (const behind of line.slice(index)) {
      behind.gapMs = nowMs;
      this.schedule(behind);
    }
  }
}

/** How long a call took. Undefined for an event that ends none. */
function latencyOf(event: CapsuleEvent): number | undefined {
  switch (event.type) {
    case 'attempt.succeeded':
      return event.latencyMs;
    case 'attempt.failed':
      // Its 0 ms are not a quick answer: nobody was asked.
      return event.reason === 'circuit_open' ? undefined : event.latencyMs;
    default:
      return undefined;
  }
}

function tell(
  key: string,
  events: readonly CapsuleEvent[] = [],
  listener: JourneyListener,
): void {
  for (const event of events) listener.reached?.(key, event);
}

/** Says with which of the things that an event led to it is to be seen. */
function tellWith(
  traveller: Traveller,
  led: readonly Todo[],
  event: CapsuleEvent,
): void {
  const [first] = led;
  if (first === undefined) {
    // It is in the loop, and an attempt was made without a call.
    traveller.untold.push(event);
    return;
  }
  first.events = traveller.untold;
  traveller.untold = [];
  const shows = led.find(({ move }) => move === moveOf(event)) ?? first;
  (shows.events ??= []).push(event);
}

/** The move that shows an event: before it, the capsule is still on its way. */
function moveOf(event: CapsuleEvent): Todo['move'] {
  switch (event.type) {
    case 'delivery.created':
    case 'delivery.replayed':
      return 'inbound';
    case 'attempt.started':
      return 'deliver';
    case 'attempt.succeeded':
      return 'accept';
    case 'attempt.failed':
      return event.reason === 'circuit_open' ? 'turnBack' : 'bounce';
    case 'retry.scheduled':
    case 'delivery.parked':
      return 'circle';
    case 'delivery.dead_lettered':
      // It is in the bin.
      return 'end';
  }
}
