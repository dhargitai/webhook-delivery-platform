import type { CircuitState } from '../contract/viz-event.js';
import type { Traffic } from '../engine/journeys.js';

/**
 * Whether the barrier before a building is shut.
 *
 * The circuit alone cannot decide. Events are ahead of the capsules, so when a
 * circuit opens, some that were really sent are still on their way. They must
 * not fly through a shut barrier, and one that was stopped must not turn back
 * at an open one. The test call of a half-open circuit is let through the same
 * way as any other call.
 */
export function isGateShut(
  circuit: CircuitState,
  { calling, stopping }: Traffic,
): boolean {
  if (calling) return false;
  return circuit !== 'closed' || stopping;
}
