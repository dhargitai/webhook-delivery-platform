import type { CircuitState } from '../contract/viz-event.js';

/**
 * The state to draw for each circuit. `Journeys` says when it changes, so that
 * a lamp goes with the capsules and not with the events, which are ahead.
 *
 * Not React state: the scene asks for it on every frame, and a change must not
 * render anything again.
 */
export class ShownCircuits {
  private readonly circuits = new Map<string, CircuitState>();

  constructor(
    /** Hears of each change, for what is shown outside the scene. */
    private readonly onShow: (
      endpointId: string,
      state: CircuitState,
    ) => void = () => {},
  ) {}

  show(endpointId: string, state: CircuitState): void {
    this.circuits.set(endpointId, state);
    this.onShow(endpointId, state);
  }

  at(endpointId: string): CircuitState {
    return this.circuits.get(endpointId) ?? 'closed';
  }

  /** Another story starts: every circuit is closed again. */
  reset(): void {
    this.circuits.clear();
  }
}
