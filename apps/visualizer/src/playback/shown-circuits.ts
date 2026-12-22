import type { CircuitState, VizEvent } from '../contract/viz-event.js';

interface Shown {
  state: CircuitState;
  /** Since when, on the viewer's clock, in ms. */
  since: number;
  /** What it changed to since, oldest first. */
  next: CircuitState[];
}

/**
 * The state to draw for each circuit, kept from the events alone.
 *
 * It can be a little behind. A test of a broken endpoint is often over within
 * 10 ms, less than a frame, so a half-open circuit is shown for at least
 * `testMs` before what came of it.
 *
 * Not React state: the scene asks for it on every frame, and a change must not
 * render anything again.
 */
export class ShownCircuits {
  private readonly circuits = new Map<string, Shown>();
  private lastSeq = -1;

  constructor(private readonly testMs: number) {}

  /** Takes the next events, in order. One it has already seen is ignored. */
  add(events: readonly VizEvent[]): void {
    for (const event of events) {
      if (event.seq <= this.lastSeq) continue;
      this.lastSeq = event.seq;
      if (event.type !== 'circuit.changed') continue;
      const circuit = this.circuitOf(event.endpointId);
      // The last test and its result are enough. More would pile up whenever
      // the story runs faster than the tests can be shown.
      circuit.next = [...circuit.next, event.state].slice(-2);
    }
  }

  /** Another story starts: every circuit is closed again. */
  reset(): void {
    this.circuits.clear();
    this.lastSeq = -1;
  }

  /** What to draw at `now`, on the viewer's clock, in ms. */
  at(endpointId: string, now: number): CircuitState {
    const circuit = this.circuitOf(endpointId);
    while (
      circuit.state !== 'half_open' ||
      now - circuit.since >= this.testMs
    ) {
      const state = circuit.next.shift();
      if (state === undefined) break;
      circuit.state = state;
      circuit.since = now;
    }
    return circuit.state;
  }

  private circuitOf(endpointId: string): Shown {
    let circuit = this.circuits.get(endpointId);
    if (circuit === undefined) {
      circuit = { state: 'closed', since: 0, next: [] };
      this.circuits.set(endpointId, circuit);
    }
    return circuit;
  }
}
