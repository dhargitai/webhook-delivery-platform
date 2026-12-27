import { Quaternion, Vector3 } from 'three';
import { createRandom } from '../simulator/random.js';
import type { Vector } from '../scene/vector.js';

/** How a capsule lies in the pile, seen from the middle of the bin's underside. */
export interface RestingPlace {
  position: Vector;
  /** Which way it points, 1 long. */
  axis: Vector;
}

/** The space for a pile, in world units. */
export interface PileShape {
  /** From the middle to the inside of a wall. */
  inner: number;
  /** The height of the floor and of the rim. */
  floor: number;
  rim: number;
  /** How much higher than the rim it may be in the middle. */
  heap: number;
  /** Of a capsule, and its whole length. */
  radius: number;
  length: number;
}

/** The side of a square of the height map. */
const CELL = 0.03;
/** How many spots each capsule tries before it takes the lowest. */
const TRIES = 40;
/** How steeply it may lie: the height it gains for each unit of length. */
const STEEPEST = 0.7;

/**
 * Works out where capsules come to rest that are thrown into a bin, one after
 * the other, without simulating a single fall.
 *
 * It keeps a map of how high the pile is at every point. A capsule tries some
 * spots at random and takes the one where it lies lowest, as if it had rolled
 * there. Then the map rises by its shape. Nothing ever goes below the map, so
 * no two capsules can be in the same place.
 */
export function restingPlaces(
  shape: PileShape,
  { most, seed }: { most: number; seed: number },
): RestingPlace[] {
  const random = createRandom(seed);
  const size = Math.ceil((2 * shape.inner) / CELL);
  const heights = new Float64Array(size * size).fill(shape.floor);

  const places: RestingPlace[] = [];
  while (places.length < most) {
    let best: Fit | undefined;
    for (let i = 0; i < TRIES; i++) {
      const fit = fitAt(shape, heights, size, {
        x: (2 * random() - 1) * shape.inner,
        z: (2 * random() - 1) * shape.inner,
        turn: random() * Math.PI,
      });
      if (fit && (best === undefined || fit.y < best.y)) best = fit;
    }
    // Full: it would stick out of the bin wherever it lay.
    if (best === undefined) break;
    for (const { cell, top } of best.tops) {
      heights[cell] = Math.max(heights[cell] ?? 0, top);
    }
    const { x, y, z, cos, sin, slope } = best;
    const long = Math.hypot(1, slope);
    places.push({
      position: [x, y, z],
      axis: [cos / long, slope / long, sin / long],
    });
  }
  return places;
}

interface Fit {
  x: number;
  /** Of its middle. */
  y: number;
  z: number;
  /** Which way it points, from above, and how steeply. */
  cos: number;
  sin: number;
  slope: number;
  /** How high the pile is with it. */
  tops: { cell: number; top: number }[];
}

/** How a capsule would lie at a spot. Undefined if there is no room. */
function fitAt(
  { inner, rim, heap, radius, length }: PileShape,
  heights: Float64Array,
  size: number,
  { x, z, turn }: { x: number; z: number; turn: number },
): Fit | undefined {
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  const half = length / 2 - radius;
  const reachX = Math.abs(x) + half * Math.abs(cos) + radius;
  const reachZ = Math.abs(z) + half * Math.abs(sin) + radius;
  const reach = Math.max(reachX, reachZ);
  if (reach > inner) return undefined;

  /** Each square under it: where along it, and how thick it is there. */
  const under: { cell: number; along: number; thick: number; need: number }[] =
    [];
  const from = (middle: number, by: number) =>
    Math.max(0, Math.floor((middle - by + inner) / CELL));
  const to = (middle: number, by: number) =>
    Math.min(size - 1, Math.floor((middle + by + inner) / CELL));
  const wide = half + radius;
  for (let row = from(z, wide); row <= to(z, wide); row++) {
    for (let column = from(x, wide); column <= to(x, wide); column++) {
      const dx = (column + 0.5) * CELL - inner - x;
      const dz = (row + 0.5) * CELL - inner - z;
      const along = Math.max(-half, Math.min(half, dx * cos + dz * sin));
      const off = Math.hypot(dx - along * cos, dz - along * sin);
      if (off >= radius) continue;
      const cell = row * size + column;
      const thick = Math.sqrt(radius * radius - off * off);
      // Its middle line has to be this high here to clear what lies below.
      under.push({ cell, along, thick, need: (heights[cell] ?? 0) + thick });
    }
  }
  const highest = (part: (along: number) => boolean) =>
    Math.max(...under.filter((u) => part(u.along)).map((u) => u.need));
  // It leans on the highest thing under each of its two ends.
  const lean =
    (highest((along) => along > half / 2) -
      highest((along) => along < -half / 2)) /
    (1.5 * half);
  const slope = Math.max(-STEEPEST, Math.min(STEEPEST, lean));
  const y = Math.max(...under.map((u) => u.need - slope * u.along));

  // A heap: the further from the middle, the lower, down to the rim.
  const top = y + Math.abs(slope) * half + radius;
  if (top > rim + heap * (1 - reach / inner)) return undefined;
  const tops = under.map(({ cell, along, thick }) => ({
    cell,
    top: y + slope * along + thick,
  }));
  return { x, y, z, cos, sin, slope, tops };
}

/** How a capsule stands before it is turned: along the y axis. */
const STANDING = new Vector3(0, 1, 0);
/** The share of a fall after which it lands for the first time. */
const LANDS = 0.6;

/**
 * The dead letters in the bin: how many there are, and where each one is. It
 * follows from the time alone, like everything else that moves.
 */
export class Pile {
  /** When each one leaves the tube, in s, in order. */
  private drops: number[] = [];
  private readonly turns: Quaternion[];
  /** Used again for each answer, so that a frame makes no garbage. */
  private readonly pose = { position: new Vector3(), turn: new Quaternion() };

  constructor(
    private readonly places: readonly RestingPlace[],
    /**
     * The height of the tube's mouth, and how a capsule falls from there. Can be
     * replaced at any time.
     */
    public fall: { mouth: number; seconds: number; hop: number },
  ) {
    this.turns = places.map(({ axis }) =>
      new Quaternion().setFromUnitVectors(STANDING, new Vector3(...axis)),
    );
  }

  drop(at: number): void {
    this.drops.push(at);
  }

  reset(): void {
    this.drops = [];
  }

  /** All that have come out of the tube, also when the bin is full. */
  count(now: number): number {
    // From the end: nearly all of them are long over.
    let count = this.drops.length;
    while (count > 0 && (this.drops[count - 1] ?? 0) > now) count--;
    return count;
  }

  /** How many places are taken. */
  shown(now: number): number {
    return Math.min(this.count(now), this.places.length);
  }

  isMoving(now: number): boolean {
    const last = this.drops[this.count(now) - 1];
    return last !== undefined && now < last + this.fall.seconds;
  }

  /** Where the capsule in a place is. The answer is overwritten by the next. */
  at(place: number, now: number): { position: Vector3; turn: Quaternion } {
    const { position, turn } = this.pose;
    const rest = this.places[place];
    const turned = this.turns[place];
    if (rest === undefined || turned === undefined) return this.pose;
    const since = now - this.droppedAt(place, now);
    const share = Math.min(1, Math.max(0, since / this.fall.seconds));
    const [x, y, z] = rest.position;
    position.set(x * share, y + this.heightOver(share, y), z * share);
    if (share === 1) position.set(x, y, z);
    // It comes out of the tube upright, and tumbles to how it will lie.
    turn.identity().slerp(turned, Math.min(1, share / LANDS));
    return this.pose;
  }

  /** Falls, lands, and hops once: two pieces of a parabola. */
  private heightOver(share: number, rest: number): number {
    const { mouth, hop } = this.fall;
    if (share < LANDS) return (mouth - rest) * (1 - (share / LANDS) ** 2);
    const inHop = (share - LANDS) / (1 - LANDS);
    return 4 * hop * inHop * (1 - inHop);
  }

  /** When the capsule that has this place now came out of the tube. */
  private droppedAt(place: number, now: number): number {
    const { length } = this.places;
    const count = this.count(now);
    // When all are taken, the last ones are given out again, in turn: those on
    // top, where one more or less is not seen.
    const again = Math.min(TOP, length);
    const first = length - again;
    if (count <= length || place < first) return this.drops[place] ?? 0;
    const rounds = Math.floor((count - 1 - place) / again);
    return this.drops[place + rounds * again] ?? 0;
  }
}

/** How many of the last places are used again when the bin is full. */
const TOP = 12;
