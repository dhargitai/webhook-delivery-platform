import { createContext } from 'react';
import { Hatch, type Hit } from '../engine/hatch.js';

/** The hatches of all buildings, by endpoint. */
export class Hatches {
  private readonly hatches = new Map<string, Hatch>();

  of(endpointId: string): Hatch {
    const hatch = this.hatches.get(endpointId) ?? new Hatch();
    this.hatches.set(endpointId, hatch);
    return hatch;
  }

  hit(endpointId: string, hit: Hit, seconds: number): void {
    this.of(endpointId).hit(hit, seconds);
  }

  /** Another story starts: what was to happen in the last one does not count. */
  reset(): void {
    this.hatches.clear();
  }
}

/** Lets a building find its hatch, as `CircuitsContext` does for its circuit. */
export const HatchesContext = createContext(new Hatches());
