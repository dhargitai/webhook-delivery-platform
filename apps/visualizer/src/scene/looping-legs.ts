import type { Leg } from '../engine/leg.js';
import { LEG_STRIDE } from '../engine/leg-shader.js';
import { legAt } from './route.js';

/** What a capsule does over and over, until the events decide. */
export interface Journey {
  /** For each leg what the shader has to know: its row, and `legCode`. */
  stops: readonly { row: number; code: number }[];
  legs: readonly Leg[];
  /** How long ago it started, in seconds, when the scene appears. */
  ahead: number;
}

/**
 * Keeps the list that tells the shader which leg each capsule is on. It is
 * written to only when a leg ends, about once in 2 seconds for a capsule, and
 * not on every frame.
 */
export class LoopingLegs {
  /** For each capsule: start and duration in seconds, row, code. */
  readonly data: Float32Array<ArrayBuffer>;
  /** When the leg of each capsule ends. All have one to write at first. */
  private readonly ends: Float64Array;

  /** When it was last asked. */
  private last = -Infinity;

  constructor(private readonly journeys: readonly Journey[]) {
    this.data = new Float32Array(journeys.length * LEG_STRIDE);
    this.ends = new Float64Array(journeys.length).fill(-Infinity);
  }

  /** Writes the legs that began since the last call, and tells how many. */
  update(now: number): number {
    // Another story has begun, and its time starts again: nothing holds.
    if (now < this.last) this.ends.fill(-Infinity);
    this.last = now;
    let written = 0;
    this.journeys.forEach(({ stops, legs, ahead }, i) => {
      if (now < (this.ends[i] ?? 0)) return;
      const { index, elapsed } = legAt(legs, now + ahead);
      const stop = stops[index];
      const duration = legs[index]?.duration;
      if (stop === undefined || duration === undefined) return;
      const start = now - elapsed;
      this.data.set([start, duration, stop.row, stop.code], i * LEG_STRIDE);
      this.ends[i] = start + duration;
      written++;
    });
    return written;
  }
}
