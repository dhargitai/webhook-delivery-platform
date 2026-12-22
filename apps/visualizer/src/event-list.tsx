import { useState } from 'react';
import type { VizEvent } from './contract/viz-event.js';
import { Simulator } from './simulator/simulator.js';

const SHOWN = 50;

/** Runs a story just far enough to have its first `count` events. */
function firstEvents(seed: number, count: number): VizEvent[] {
  const simulator = new Simulator({ seed });
  const events: VizEvent[] = [];
  for (let second = 1; events.length < count; second++) {
    events.push(...simulator.advance(second * 1_000));
  }
  return events.slice(0, count);
}

function describeEvent(event: VizEvent): string {
  switch (event.type) {
    case 'event.published':
      return `${event.eventId} ${event.eventType} from ${event.tenantId}`;
    case 'attempt.succeeded':
      return `${event.deliveryId} to ${event.endpointId}, ${event.status} in ${event.latencyMs} ms`;
    case 'circuit.changed':
      return `${event.endpointId} is ${event.state}`;
    default:
      return `${event.deliveryId} to ${event.endpointId}`;
  }
}

/** The start of a simulated story, as text. */
export function EventList() {
  const [seed, setSeed] = useState(1);

  return (
    <section>
      <h2>The first {SHOWN} events</h2>
      <label>
        Seed{' '}
        <input
          type="number"
          step={1}
          value={seed}
          onChange={(event) => setSeed(Number(event.target.value))}
        />
      </label>
      <ol style={{ fontFamily: 'monospace' }}>
        {firstEvents(seed, SHOWN).map((event) => (
          <li key={event.seq}>
            {(event.at / 1_000).toFixed(3)} s <strong>{event.type}</strong>{' '}
            {describeEvent(event)}
          </li>
        ))}
      </ol>
    </section>
  );
}
