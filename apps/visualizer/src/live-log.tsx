import { useEffect, useRef, useState } from 'react';
import type { CircuitState, VizEvent } from './contract/viz-event.js';
import {
  ENDPOINT_BEHAVIOURS,
  type EndpointBehaviour,
} from './simulator/behaviour.js';
import { Simulator } from './simulator/simulator.js';
import { WORLD } from './simulator/world.js';

/** How often the story moves on, in ms. */
const TICK_MS = 100;
/**
 * The most story time one tick may cover, in ms. A tab in the background is
 * ticked rarely, and must not catch up on all it missed at once.
 */
const MAX_STEP_MS = 1_000;
const KEPT = 2_000;
const SHOWN = 40;

const ENDPOINT_IDS = WORLD.tenants.flatMap((tenant) =>
  tenant.endpoints.map((endpoint) => endpoint.id),
);

type Behaviours = Record<string, EndpointBehaviour>;
/** By endpoint id; one that never changed is missing, and closed. */
type Circuits = Record<string, CircuitState>;

/**
 * Plays a story in real time, and returns its latest events, oldest first, and
 * the state of its circuits. A new seed or time scale starts it over; a changed behaviour does not.
 */
function useStory(seed: number, timeScale: number, behaviours: Behaviours) {
  const [events, setEvents] = useState<VizEvent[]>([]);
  const [circuits, setCircuits] = useState<Circuits>({});
  const simulator = useRef<Simulator | null>(null);

  useEffect(() => {
    const current = new Simulator({ seed, timeScale });
    simulator.current = current;
    setEvents([]);
    setCircuits({});
    let storyMs = 0;
    let lastTick = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      storyMs += Math.min(now - lastTick, MAX_STEP_MS);
      lastTick = now;
      const fresh = current.advance(storyMs);
      if (fresh.length > 0) {
        setEvents((before) => [...before, ...fresh].slice(-KEPT));
      }
      const changed = fresh.flatMap((event) =>
        event.type === 'circuit.changed'
          ? [[event.endpointId, event.state] as const]
          : [],
      );
      if (changed.length > 0) {
        setCircuits((before) => ({
          ...before,
          ...Object.fromEntries(changed),
        }));
      }
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [seed, timeScale]);

  // After the effect above, so a story that starts over keeps what is broken.
  useEffect(() => {
    for (const [endpointId, behaviour] of Object.entries(behaviours)) {
      simulator.current?.setEndpointBehaviour(endpointId, behaviour);
    }
  }, [seed, timeScale, behaviours]);

  return { events, circuits };
}

/** Failures and what follows from them, up to the success that ends it. */
function isTrouble(event: VizEvent): boolean {
  switch (event.type) {
    case 'attempt.failed':
    case 'retry.scheduled':
    case 'delivery.parked':
    case 'delivery.dead_lettered':
    case 'circuit.changed':
      return true;
    case 'attempt.succeeded':
      return event.attempt > 1;
    default:
      return false;
  }
}

function describeEvent(event: VizEvent): string {
  switch (event.type) {
    case 'event.published':
      return `${event.eventId} ${event.eventType} from ${event.tenantId}`;
    case 'circuit.changed':
      return `${event.endpointId} is ${event.state.replace('_', '-')}`;
    case 'attempt.succeeded':
      return `${event.deliveryId} to ${event.endpointId}, attempt ${event.attempt}: ${event.status} in ${event.latencyMs} ms`;
    case 'attempt.failed':
      return `${event.deliveryId} to ${event.endpointId}, attempt ${event.attempt}: ${event.reason} ${event.status ?? ''} after ${event.latencyMs} ms`;
    case 'retry.scheduled':
      return `${event.deliveryId} to ${event.endpointId}, attempt ${event.nextAttempt} in ${(event.delayMs / 1_000).toFixed(1)} s`;
    case 'delivery.parked':
      return `${event.deliveryId} to ${event.endpointId}, ${event.reason}, for ${(event.delayMs / 1_000).toFixed(1)} s`;
    case 'delivery.dead_lettered':
      return `${event.deliveryId} to ${event.endpointId}, after ${event.attempts} attempts`;
    default:
      return `${event.deliveryId} to ${event.endpointId}`;
  }
}

/** A simulated story as text, with buttons that break its endpoints. */
export function LiveLog({ timeScale }: { timeScale: number }) {
  const [seed, setSeed] = useState(1);
  const [onlyTrouble, setOnlyTrouble] = useState(false);
  const [behaviours, setBehaviours] = useState<Behaviours>({});
  const { events, circuits } = useStory(seed, timeScale, behaviours);
  const shown = events
    .filter((event) => !onlyTrouble || isTrouble(event))
    .slice(-SHOWN)
    .reverse();

  return (
    <section>
      <h2>Live log</h2>
      {ENDPOINT_IDS.map((endpointId) => (
        <div key={endpointId} role="group" aria-label={endpointId}>
          {ENDPOINT_BEHAVIOURS.map((behaviour) => (
            <button
              key={behaviour}
              type="button"
              aria-pressed={(behaviours[endpointId] ?? 'healthy') === behaviour}
              style={{
                fontWeight:
                  (behaviours[endpointId] ?? 'healthy') === behaviour
                    ? 'bold'
                    : 'normal',
              }}
              onClick={() =>
                setBehaviours((all) => ({ ...all, [endpointId]: behaviour }))
              }
            >
              {behaviour}
            </button>
          ))}{' '}
          {endpointId}{' '}
          <em>
            circuit {(circuits[endpointId] ?? 'closed').replace('_', '-')}
          </em>
        </div>
      ))}
      <p>
        <label>
          Seed{' '}
          <input
            type="number"
            step={1}
            value={seed}
            onChange={(event) => setSeed(Number(event.target.value))}
          />
        </label>{' '}
        <label>
          <input
            type="checkbox"
            checked={onlyTrouble}
            onChange={(event) => setOnlyTrouble(event.target.checked)}
          />{' '}
          Only trouble
        </label>
      </p>
      <ul style={{ fontFamily: 'monospace' }}>
        {shown.map((event) => (
          <li key={event.seq}>
            {(event.at / 1_000).toFixed(1)} s <strong>{event.type}</strong>{' '}
            {describeEvent(event)}
          </li>
        ))}
      </ul>
    </section>
  );
}
