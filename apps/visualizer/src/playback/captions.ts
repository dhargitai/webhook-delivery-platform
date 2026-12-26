import type { CircuitState } from '../contract/viz-event.js';
import type { CapsuleLeg, JourneyListener } from '../engine/journeys.js';
import type { EndpointBehaviour } from '../simulator/behaviour.js';

/**
 * - `start`: nothing has happened yet, so it says what a capsule is.
 * - `refused`: an endpoint did not take a delivery.
 * - `opened`: its circuit opened.
 * - `stillDown`: the test of an open circuit failed.
 * - `dead`: a delivery is given up on.
 * - `repaired`: the visitor repaired an endpoint whose circuit is not closed.
 * - `back`: a circuit closed.
 */
export type CaptionKind =
  'start' | 'refused' | 'opened' | 'stillDown' | 'dead' | 'repaired' | 'back';

/** What to say, without the words. */
export interface Caption {
  kind: CaptionKind;
  /** Who it is about, if it names one. */
  endpointId?: string;
}

export const FIRST_CAPTION: Caption = { kind: 'start' };

/**
 * Decides which line explains the story now. It hears of the capsules and the
 * lamps and not of the events, which are seconds ahead: a line must not explain
 * what nobody has seen yet.
 *
 * It reads no clock. Whoever shows the line passes in the viewer's time, which
 * goes on when the story is paused, as reading does.
 */
export class Captions implements Pick<JourneyListener, 'begin' | 'end'> {
  private current = FIRST_CAPTION;
  /** When it was first shown. Undefined until someone asks for it. */
  private sinceMs: number | undefined;
  /** What comes after it. Only the newest: older news is no news. */
  private next: Caption | undefined;
  private readonly behaviours = new Map<string, EndpointBehaviour>();
  private readonly circuits = new Map<string, CircuitState>();
  /** What was told in this outage, as `kind endpoint`. */
  private readonly told = new Set<string>();

  constructor(private readonly leastMs: number) {}

  /** The caption to show, `nowMs` on the viewer's clock. */
  read(nowMs: number): Caption {
    this.sinceMs ??= nowMs;
    if (this.next !== undefined && nowMs - this.sinceMs >= this.leastMs) {
      this.current = this.next;
      this.sinceMs = nowMs;
      this.next = undefined;
    }
    return this.current;
  }

  begin(_key: string, { kind, endpointId, latencyMs }: CapsuleLeg): void {
    // One without a latency is no answer. And a slow endpoint refuses nothing:
    // the platform gave up waiting.
    const isRefused = kind === 'bounce' && latencyMs !== undefined;
    if (isRefused && this.behaviours.get(endpointId) !== 'slow') {
      this.tellOnce({ kind: 'refused', endpointId }, endpointId);
    }
    if (kind === 'drop') this.tellOnce({ kind: 'dead' }, endpointId);
  }

  end(): void {}

  /** The lamp of an endpoint changes. */
  circuit(endpointId: string, state: CircuitState): void {
    const before = this.circuits.get(endpointId);
    this.circuits.set(endpointId, state);
    switch (state) {
      case 'open':
        if (before !== 'half_open') {
          this.next = { kind: 'opened', endpointId };
        } else if (!this.isHealthy(endpointId)) {
          // After a repair, this was a test from before it.
          this.next = { kind: 'stillDown', endpointId };
        }
        return;
      case 'closed':
        this.next = { kind: 'back', endpointId };
        return;
      // Over in about a second, too soon to read about it.
      case 'half_open':
        return;
    }
  }

  /** The visitor broke or repaired an endpoint. */
  behave(endpointId: string, behaviour: EndpointBehaviour): void {
    this.behaviours.set(endpointId, behaviour);
    if (this.isHealthy(endpointId)) {
      const circuit = this.circuits.get(endpointId) ?? 'closed';
      if (circuit !== 'closed') this.next = { kind: 'repaired' };
      return;
    }
    this.told.delete(`refused ${endpointId}`);
    this.told.delete(`dead ${endpointId}`);
  }

  /** Another story starts. What the visitor broke is still broken in it. */
  reset(): void {
    this.current = FIRST_CAPTION;
    this.sinceMs = undefined;
    this.next = undefined;
    this.circuits.clear();
    this.told.clear();
  }

  private isHealthy(endpointId: string): boolean {
    return (this.behaviours.get(endpointId) ?? 'healthy') === 'healthy';
  }

  /** For what happens to capsule after capsule: once in an outage is enough. */
  private tellOnce(caption: Caption, endpointId: string): void {
    const key = `${caption.kind} ${endpointId}`;
    if (this.told.has(key)) return;
    this.told.add(key);
    this.next = caption;
  }
}
