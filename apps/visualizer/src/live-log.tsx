import { useEffect, useRef, useState } from 'react';
import type { CircuitState, VizEvent } from './contract/viz-event.js';
import {
  type Counts,
  EndpointCounts,
  NO_COUNTS,
} from './playback/endpoint-counts.js';
import {
  ENDPOINT_BEHAVIOURS,
  type EndpointBehaviour,
} from './simulator/behaviour.js';
import { WORLD } from './simulator/world.js';
import type { OpenStory, StorySource } from './sources/event-source.js';

const KEPT = 2_000;
const SHOWN = 40;
/** How often the counts on the page change, in ms: slow enough to read. */
const COUNTS_MS = 500;
const COUNT_NAMES = ['delivered', 'retrying', 'parked', 'dead'] as const;

const SPEEDS = [
  { speed: 0, name: 'pause' },
  { speed: 0.5, name: '0.5x' },
  { speed: 1, name: '1x' },
  { speed: 4, name: '4x' },
] as const;

const ENDPOINT_IDS = WORLD.tenants.flatMap((tenant) =>
  tenant.endpoints.map((endpoint) => endpoint.id),
);

type Behaviours = Record<string, EndpointBehaviour>;
/** By endpoint id; one that never changed is missing, and closed. */
type Circuits = Record<string, CircuitState>;

/**
 * Plays a story, and returns its latest events, oldest first, the state of its
 * circuits, the counts of its deliveries, and a way to replay a dead letter. A new seed or time scale starts
 * it over; a changed behaviour or speed does not.
 */
function useStory({
  openStory,
  seed,
  timeScale,
  behaviours,
  speed,
}: {
  openStory: OpenStory;
  seed: number;
  timeScale: number;
  behaviours: Behaviours;
  speed: number;
}) {
  const [events, setEvents] = useState<VizEvent[]>([]);
  const [circuits, setCircuits] = useState<Circuits>({});
  const [counts, setCounts] = useState<Record<string, Counts>>({});
  const source = useRef<StorySource | null>(null);

  useEffect(() => {
    const current = openStory({ seed, timeScale });
    source.current = current;
    setEvents([]);
    setCircuits({});
    setCounts({});
    const tally = new EndpointCounts();
    const timer = setInterval(() => setCounts(tally.snapshot()), COUNTS_MS);
    const unsubscribe = current.subscribe((batch) => {
      tally.add(batch);
      setEvents((before) => [...before, ...batch].slice(-KEPT));
      const changed = batch.flatMap((event) =>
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
    });
    return () => {
      clearInterval(timer);
      unsubscribe();
      current.close();
    };
  }, [openStory, seed, timeScale]);

  // These two come after the effect above, so a story that starts over keeps
  // its speed and what is broken.
  useEffect(() => {
    source.current?.send({ type: 'setSpeed', speed });
  }, [openStory, seed, timeScale, speed]);

  useEffect(() => {
    for (const [endpointId, behaviour] of Object.entries(behaviours)) {
      source.current?.send({
        type: 'setEndpointBehaviour',
        endpointId,
        behaviour,
      });
    }
  }, [openStory, seed, timeScale, behaviours]);

  const replay = (deliveryId: string) =>
    source.current?.send({ type: 'replay', deliveryId });

  return { events, circuits, counts, replay };
}

/** Failures and what follows from them, up to the success that ends it. */
function isTrouble(event: VizEvent): boolean {
  switch (event.type) {
    case 'attempt.failed':
    case 'retry.scheduled':
    case 'delivery.parked':
    case 'delivery.dead_lettered':
    case 'delivery.replayed':
    case 'circuit.changed':
      return true;
    case 'attempt.succeeded':
      return event.attempt > 1 || event.replayId !== undefined;
    default:
      return false;
  }
}

function describeDelivery(event: {
  deliveryId: string;
  endpointId: string;
  replayId?: string;
}): string {
  const replay = event.replayId === undefined ? '' : ` (${event.replayId})`;
  return `${event.deliveryId}${replay} to ${event.endpointId}`;
}

function describeEvent(event: VizEvent): string {
  switch (event.type) {
    case 'event.published':
      return `${event.eventId} ${event.eventType} from ${event.tenantId}`;
    case 'circuit.changed':
      return `${event.endpointId} is ${event.state.replace('_', '-')}`;
    case 'attempt.succeeded':
      return `${describeDelivery(event)}, attempt ${event.attempt}: ${event.status} in ${event.latencyMs} ms`;
    case 'attempt.failed':
      return `${describeDelivery(event)}, attempt ${event.attempt}: ${event.reason} ${event.status ?? ''} after ${event.latencyMs} ms`;
    case 'retry.scheduled':
      return `${describeDelivery(event)}, attempt ${event.nextAttempt} in ${(event.delayMs / 1_000).toFixed(1)} s`;
    case 'delivery.parked':
      return `${describeDelivery(event)}, ${event.reason}, for ${(event.delayMs / 1_000).toFixed(1)} s`;
    case 'delivery.dead_lettered':
      return `${describeDelivery(event)}, after ${event.attempts} attempts`;
    default:
      return describeDelivery(event);
  }
}

/** A simulated story as text, with buttons that break its endpoints. */
export function LiveLog({
  timeScale,
  openStory,
  startSpeed,
}: {
  timeScale: number;
  openStory: OpenStory;
  startSpeed: number;
}) {
  const [seed, setSeed] = useState(1);
  const [onlyTrouble, setOnlyTrouble] = useState(false);
  const [behaviours, setBehaviours] = useState<Behaviours>({});
  const [speed, setSpeed] = useState(startSpeed);
  const { events, circuits, counts, replay } = useStory({
    openStory,
    seed,
    timeScale,
    behaviours,
    speed,
  });
  const shown = events
    .filter((event) => !onlyTrouble || isTrouble(event))
    .slice(-SHOWN)
    .reverse();

  return (
    <section>
      <h2>Live log</h2>
      <div role="group" aria-label="Speed">
        {SPEEDS.map((choice) => (
          <button
            key={choice.name}
            type="button"
            aria-pressed={speed === choice.speed}
            style={{ fontWeight: speed === choice.speed ? 'bold' : 'normal' }}
            onClick={() => setSpeed(choice.speed)}
          >
            {choice.name}
          </button>
        ))}
      </div>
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
          {COUNT_NAMES.map((name) => (
            <span key={name} style={{ marginLeft: '1em' }}>
              {`${(counts[endpointId] ?? NO_COUNTS)[name]} ${name}`}
            </span>
          ))}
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
            {event.type === 'delivery.dead_lettered' && (
              <>
                {' '}
                <button type="button" onClick={() => replay(event.deliveryId)}>
                  Replay {event.deliveryId}
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
