import type { CircuitState, VizEvent } from '../contract/viz-event.js';
import {
  type CapsuleSource,
  OFFSET_STRIDE,
  seedOf,
  SPAN_STRIDE,
  STATUSES,
  STYLE_STRIDE,
} from '../engine/capsule-source.js';
import type { CapsuleEvent } from '../engine/capsule-moves.js';
import type { Hit } from '../engine/hatch.js';
import {
  type CapsuleLeg,
  type JourneyListener,
  Journeys,
  type Routes,
  type Traffic,
} from '../engine/journeys.js';
import { LEG_STRIDE, legCode } from '../engine/leg-shader.js';
import { Slots } from '../engine/slots.js';
import type { StoryFollower } from '../sources/follow-story.js';
import { CAPSULES } from '../tuning/capsules.js';
import { LAYOUT } from '../tuning/layout.js';
import { TUBES } from '../tuning/tubes.js';
import { curveRows } from './curve-rows.js';
import { MANNERS } from './story-routes.js';
import { TUBE_LIST } from './tube-list.js';

/** Which rows the tubes have does not depend on how much they bend. */
const ROWS = new Map(
  curveRows(LAYOUT, TUBES.handle).map(({ id }, row) => [id, row]),
);
const LANES = new Map(TUBE_LIST.map(({ id, lanes }) => [id, lanes]));

/**
 * A leg on which nothing can be seen: it shrank to nothing before any story
 * began. Start, duration, row and code.
 */
const EMPTY = [-2, 1, 0, legCode({ rest: 'vanish', lanes: 1 })];

/** What the capsules do to the buildings that they go to. */
export interface Buildings {
  /** At a time in s. */
  hatch(endpointId: string, hit: Hit, seconds: number): void;
  circuit(endpointId: string, state: CircuitState): void;
  /** A dead letter comes out of the tube over the bin, at a time in s. */
  bin(seconds: number): void;
}

/**
 * The deliveries of the story as capsules for the shader. It hears the events
 * outside React, and the scene asks it for its lists with every frame.
 */
export class StoryCapsules
  implements CapsuleSource, StoryFollower, JourneyListener
{
  readonly legs: Float32Array<ArrayBuffer>;
  readonly spans: Float32Array<ArrayBuffer>;
  readonly styles: Float32Array<ArrayBuffer>;
  readonly offsets: Float32Array<ArrayBuffer>;
  private readonly slots: Slots;
  private readonly journeys: Journeys;
  private changed = false;
  /** Of each capsule that has a place, by key: which one, and what it does. */
  private readonly drawnByKey = new Map<
    string,
    { slot: number; leg: CapsuleLeg }
  >();
  /** The key of the one that stands out, if there is one. */
  chosen: string | null = null;

  /** `capacity` is the most capsules that are drawn at once. */
  constructor(
    readonly capacity: number,
    routes: Routes,
    /** Hears of all capsules, also the ones that are not drawn. */
    private readonly buildings: Buildings = {
      hatch: () => {},
      circuit: () => {},
      bin: () => {},
    },
    /** Hears of all capsules too, with everything that `Journeys` tells. */
    private readonly audience: Pick<
      JourneyListener,
      'begin' | 'end' | 'reached'
    > = {
      begin: () => {},
      end: () => {},
    },
  ) {
    this.legs = new Float32Array(capacity * LEG_STRIDE);
    this.spans = new Float32Array(capacity * SPAN_STRIDE);
    this.styles = new Float32Array(capacity * STYLE_STRIDE);
    for (let slot = 0; slot < capacity; slot++) {
      this.styles.set(
        [STATUSES.indexOf('capsule'), 1, seedOf(slot)],
        slot * STYLE_STRIDE,
      );
    }
    this.offsets = new Float32Array(capacity * OFFSET_STRIDE);
    this.slots = new Slots(capacity);
    this.journeys = new Journeys(routes);
  }

  /** Other ways, or other times for them. Holds for legs not begun yet. */
  setRoutes(routes: Routes): void {
    this.journeys.routes = routes;
  }

  /** Leaves out the way to the building of the attempts that this is true for. */
  hide(isHidden: (event: CapsuleEvent) => boolean): void {
    this.journeys.isHidden = isHidden;
  }

  add(events: readonly VizEvent[]): void {
    this.journeys.add(events);
  }

  reset(): void {
    this.journeys.reset();
    this.slots.reset();
    this.drawnByKey.clear();
    this.changed = true;
  }

  update(now: number): boolean {
    this.journeys.advance(now * 1_000, this);
    const { changed } = this;
    this.changed = false;
    return changed;
  }

  /** Who is on the way to the barrier of a building, `now` in s. */
  traffic(endpointId: string, now: number): Traffic {
    return this.journeys.traffic(endpointId, now * 1_000);
  }

  /** The place of the chosen one. It is given on as soon as a capsule is gone. */
  get chosenSlot(): number | undefined {
    return this.chosen === null ? undefined : this.slots.slotOf(this.chosen);
  }

  /** What each capsule that has a place does now. */
  *drawnLegs(): Iterable<{ key: string; slot: number; leg: CapsuleLeg }> {
    for (const [key, { slot, leg }] of this.drawnByKey)
      yield { key, slot, leg };
  }

  get count(): number {
    return this.slots.reach;
  }

  /** How many capsules have a place. */
  get drawn(): number {
    return this.slots.drawn;
  }

  /** How many there are, with those that found no place. */
  get live(): number {
    return this.slots.live;
  }

  begin(key: string, leg: CapsuleLeg): void {
    this.audience.begin(key, leg);
    const { kind, tube, startMs, durationMs, from, to, look, endpointId } = leg;
    if (kind === 'accept')
      this.buildings.hatch(endpointId, 'gulp', startMs / 1_000);
    if (kind === 'bounce')
      this.buildings.hatch(endpointId, 'slam', startMs / 1_000);
    if (kind === 'drop') this.buildings.bin((startMs + durationMs) / 1_000);
    const slot = this.slots.take(key);
    const row = ROWS.get(tube);
    if (slot === undefined || row === undefined) return;
    this.drawnByKey.set(key, { slot, leg });
    const code = legCode({ rest: MANNERS[kind], lanes: LANES.get(tube) ?? 1 });
    this.spans.set([from, to], slot * SPAN_STRIDE);
    this.styles.set(
      [
        STATUSES.indexOf(look.status),
        look.status === 'capsuleTest' ? CAPSULES.testGlow : 1,
        seedOf(slot),
        look.failures,
      ],
      slot * STYLE_STRIDE,
    );
    this.write(slot, [startMs / 1_000, durationMs / 1_000, row, code]);
  }

  reached(key: string, event: CapsuleEvent): void {
    this.audience.reached?.(key, event);
  }

  circuit(endpointId: string, state: CircuitState): void {
    this.buildings.circuit(endpointId, state);
  }

  end(key: string): void {
    this.audience.end(key);
    const slot = this.slots.release(key);
    this.drawnByKey.delete(key);
    // The place is still drawn, as long as there are others after it.
    if (slot !== undefined) this.write(slot, EMPTY);
  }

  private write(slot: number, leg: readonly number[]): void {
    this.legs.set(leg, slot * LEG_STRIDE);
    this.changed = true;
  }
}
