import { deliveryId } from '@wdp/domain';
import type { PacerClock } from '../load-test/pacer.js';
import type { DemoApi, ReceiverControl, WorkerKiller } from './demo-api.js';
import {
  type CircuitState,
  type DemoAttempt,
  judgeIdempotencyScene,
  judgeOutageScene,
  judgeWorkerKillScene,
  type SceneResult,
} from './judge.js';

export interface SceneDeps {
  api: DemoApi;
  receiver: ReceiverControl;
  killer: WorkerKiller;
  clock: PacerClock;
  /** One line for the viewer: what happens now, and where to look. */
  narrate: (line: string) => void;
  /** The receiver as the worker reaches it, the base of every demo endpoint. */
  receiverUrl: string;
  /** Unique per run, so a rerun never meets an earlier run's endpoints or outages. */
  runId: string;
}

export interface SceneRun extends SceneResult {
  scene: 1 | 2 | 3;
  title: string;
}

const POLL_MS = 1_000;

const SCENE_NAMES = { 1: 'outage', 2: 'crash', 3: 'idempotency' } as const;

/**
 * The event type a scene sends and subscribes its endpoint to. It names the
 * run, because endpoints outlive their run: with a type shared across runs,
 * every earlier run's endpoint is still subscribed, so a later run's event
 * fans out to it too and its delivery counts appear doubled.
 */
export function sceneEventType(runId: string, scene: 1 | 2 | 3): string {
  return `demo.${SCENE_NAMES[scene]}.${runId}`;
}

/**
 * Polls `check` until it answers true or `timeoutMs` passes. Resolves with
 * whether it held, so a scene that times out is judged on what it saw
 * rather than thrown away.
 */
async function waitFor(
  clock: PacerClock,
  timeoutMs: number,
  check: () => Promise<boolean>,
  intervalMs = POLL_MS,
): Promise<boolean> {
  const deadline = clock.now() + timeoutMs;
  for (;;) {
    if (await check()) return true;
    if (clock.now() >= deadline) return false;
    await clock.sleep(intervalMs);
  }
}

async function sendAccepted(
  api: DemoApi,
  type: string,
  payload: object,
  idempotencyKey?: string,
): Promise<string> {
  const outcome = await api.sendEvent(type, payload, idempotencyKey);
  if (outcome.status !== 202 || outcome.eventId === undefined) {
    throw new Error(`sending ${type} answered HTTP ${outcome.status}`);
  }
  return outcome.eventId;
}

// Scene 1: 30 events at 2 a second all fail, which is more than the breaker's
// 20 samples at 50% within its 60 s window.
const OUTAGE_EVENTS = 30;
const OUTAGE_SEND_GAP_MS = 500;
// How long the open circuit stays on screen before the receiver comes back.
const OUTAGE_HOLD_MS = 10_000;
// Opening needs the samples first; recovery waits out the cooldown (30 s,
// +20% jitter), then retries on the demo scale's longer tiers (up to 1 min).
const OPEN_TIMEOUT_MS = 60_000;
const RECOVERY_TIMEOUT_MS = 5 * 60_000;

export async function receiverDownScene(deps: SceneDeps): Promise<SceneRun> {
  const { api, receiver, clock, narrate } = deps;
  const key = `${deps.runId}-s1`;
  const eventType = sceneEventType(deps.runId, 1);
  const endpointId = await api.createEndpoint(
    `${deps.receiverUrl}/hook/${key}`,
    [eventType],
  );
  narrate(
    `Registered endpoint ${endpointId}. Open it in the dashboard (Endpoints) to watch its circuit chip, and the Delivery log to watch the attempts.`,
  );

  await receiver.setOutage(key, true);
  narrate(
    `The receiver is down: every call to it answers 503. Sending ${OUTAGE_EVENTS} events, 2 a second...`,
  );
  let circuitSeenOpen = false;
  const readCircuit = async (): Promise<CircuitState> => {
    const state = await api.circuit(endpointId);
    if (state === 'open' && !circuitSeenOpen) {
      circuitSeenOpen = true;
      narrate(
        'The circuit is OPEN: the worker stops calling the receiver, and parks its jobs without using up their attempts.',
      );
    }
    return state;
  };

  const eventIds: string[] = [];
  for (let i = 0; i < OUTAGE_EVENTS; i++) {
    eventIds.push(await sendAccepted(api, eventType, { n: i + 1 }));
    await readCircuit();
    await clock.sleep(OUTAGE_SEND_GAP_MS);
  }
  narrate(
    'Every event was accepted (202): failed attempts are retried with backoff.',
  );

  await waitFor(
    clock,
    OPEN_TIMEOUT_MS,
    async () => (await readCircuit()) === 'open',
  );
  if (circuitSeenOpen) await clock.sleep(OUTAGE_HOLD_MS);

  await receiver.setOutage(key, false);
  narrate(
    'The receiver is back. Once the cooldown ends, one probe goes through; its success closes the circuit and the parked deliveries resume.',
  );

  // The last reads, kept for the judge whether the wait succeeds or runs out.
  const last: { circuit: CircuitState; attempts: DemoAttempt[] } = {
    circuit: 'unknown',
    attempts: [],
  };
  await waitFor(clock, RECOVERY_TIMEOUT_MS, async () => {
    last.circuit = await readCircuit();
    last.attempts = await api.attempts({ endpointId });
    const delivered = new Set(
      last.attempts.filter((a) => a.status === 'success').map((a) => a.eventId),
    );
    return (
      last.circuit === 'closed' && eventIds.every((id) => delivered.has(id))
    );
  });
  if (last.circuit === 'closed') narrate('The circuit is CLOSED again.');

  return {
    scene: 1,
    title:
      'Receiver down: retries, the breaker opening and closing, deliveries resuming',
    ...judgeOutageScene({
      eventIds,
      circuitSeenOpen,
      finalCircuit: last.circuit,
      attempts: last.attempts,
    }),
  };
}

// The receiver holds each call this long, which leaves time to kill the
// worker while the call is open.
const SLOW_CALL_MS = 5_000;
const ARRIVAL_TIMEOUT_MS = 30_000;
// The restarted worker reconnects, takes the job back and calls again.
const REDELIVERY_TIMEOUT_MS = 90_000;

export async function workerKillScene(deps: SceneDeps): Promise<SceneRun> {
  const { api, receiver, killer, clock, narrate } = deps;
  const key = `${deps.runId}-s2`;
  const eventType = sceneEventType(deps.runId, 2);
  const endpointId = await api.createEndpoint(
    `${deps.receiverUrl}/hook/${key}?latency=${SLOW_CALL_MS}`,
    [eventType],
  );
  const eventId = await sendAccepted(api, eventType, { scene: 2 });
  const webhookId = deliveryId(eventId, endpointId);
  narrate(
    `Sent event ${eventId} to a receiver that takes ${SLOW_CALL_MS / 1000} s to answer. Its webhook-id is ${webhookId}.`,
  );

  const arrived = await waitFor(
    clock,
    ARRIVAL_TIMEOUT_MS,
    async () => (await receiver.hits(webhookId)) >= 1,
    100,
  );
  if (arrived) {
    const killed = await killer.killAndRestart();
    narrate(
      `The call is open: killed ${killed === 1 ? 'the worker' : `all ${killed} workers`} with SIGKILL and started again. The job was never acked, so the broker hands it out again.`,
    );
  } else {
    narrate('The call never reached the receiver, so nothing was killed.');
  }

  let attempts: DemoAttempt[] = [];
  let receiverHits = 0;
  await waitFor(clock, REDELIVERY_TIMEOUT_MS, async () => {
    attempts = await api.attempts({ eventId });
    receiverHits = await receiver.hits(webhookId);
    return receiverHits >= 2 && attempts.some((a) => a.status === 'success');
  });
  narrate(
    'In the Delivery log (filter by the event id): one successful attempt. The receiver saw the webhook-id twice and can deduplicate on it.',
  );

  return {
    scene: 2,
    title: 'Worker killed mid-delivery: nothing lost',
    ...judgeWorkerKillScene({
      eventId,
      deliveryId: webhookId,
      receiverHits,
      attempts,
    }),
  };
}

const DELIVERY_TIMEOUT_MS = 30_000;
// After the first success, time for any second delivery to show itself.
const SETTLE_MS = 3_000;

export async function idempotencyScene(deps: SceneDeps): Promise<SceneRun> {
  const { api, receiver, clock, narrate } = deps;
  const key = `${deps.runId}-s3`;
  const eventType = sceneEventType(deps.runId, 3);
  const endpointId = await api.createEndpoint(
    `${deps.receiverUrl}/hook/${key}`,
    [eventType],
  );
  const idempotencyKey = `${deps.runId}-order-42`;
  const body = { order: 42 };

  const firstEventId = await sendAccepted(api, eventType, body, idempotencyKey);
  const repeat = await api.sendEvent(eventType, body, idempotencyKey);
  narrate(
    `Sent the same event twice with Idempotency-Key ${idempotencyKey}: ${firstEventId}, then ${repeat.eventId ?? `HTTP ${repeat.status}`}.`,
  );
  const conflict = await api.sendEvent(
    eventType,
    { order: 43 },
    idempotencyKey,
  );
  narrate(`The same key with another body answered ${conflict.status}.`);

  const webhookId = deliveryId(firstEventId, endpointId);
  let attempts: DemoAttempt[] = [];
  const delivered = await waitFor(clock, DELIVERY_TIMEOUT_MS, async () => {
    attempts = await api.attempts({ eventId: firstEventId });
    return attempts.some((a) => a.status === 'success');
  });
  if (delivered) await clock.sleep(SETTLE_MS);
  attempts = await api.attempts({ eventId: firstEventId });
  const receiverHits = await receiver.hits(webhookId);

  return {
    scene: 3,
    title: 'The same Idempotency-Key twice: one event',
    ...judgeIdempotencyScene({
      firstEventId,
      repeatEventId: repeat.eventId ?? `none (HTTP ${repeat.status})`,
      conflictStatus: conflict.status,
      receiverHits,
      attempts,
    }),
  };
}
