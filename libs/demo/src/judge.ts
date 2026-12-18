/** One logged attempt, as the demo reads it back through `GET /v1/attempts`. */
export interface DemoAttempt {
  eventId: string;
  /** The `webhook-id` the receiver saw. */
  deliveryId: string;
  attemptNo: number;
  status: 'success' | 'failure';
}

export type CircuitState = 'closed' | 'open' | 'half_open' | 'unknown';

/**
 * A scene's verdict. `evidence` is what was shown to hold, in the order a
 * viewer would follow it; `reasons` is every way the scene failed, empty on a
 * pass.
 */
export interface SceneResult {
  pass: boolean;
  evidence: string[];
  reasons: string[];
}

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

function verdict(evidence: string[], reasons: string[]): SceneResult {
  return { pass: reasons.length === 0, evidence, reasons };
}

export interface OutageObservations {
  /** The events sent while the receiver was down. */
  eventIds: readonly string[];
  /** Whether a read of the circuit ever answered `open`. */
  circuitSeenOpen: boolean;
  /** The circuit's last read, once every event was delivered or the wait ran out. */
  finalCircuit: CircuitState;
  attempts: readonly DemoAttempt[];
}

/**
 * Scene 1: the receiver goes down, retries pile up, the breaker opens, the
 * receiver comes back, one probe closes the circuit and every event is
 * delivered.
 */
export function judgeOutageScene(o: OutageObservations): SceneResult {
  const evidence: string[] = [];
  const reasons: string[] = [];

  if (o.eventIds.length === 0) {
    reasons.push('no event was sent');
    return verdict(evidence, reasons);
  }
  evidence.push(
    `${plural(o.eventIds.length, 'event')} sent while the receiver was down`,
  );

  const failures = o.attempts.filter((a) => a.status === 'failure').length;
  if (failures === 0) reasons.push('the outage caused no failed attempt');
  else evidence.push(`${plural(failures, 'failed attempt')} during the outage`);

  if (o.circuitSeenOpen) evidence.push('circuit seen open');
  else reasons.push('the circuit was never seen open');

  const delivered = new Set(
    o.attempts.filter((a) => a.status === 'success').map((a) => a.eventId),
  );
  const lost = o.eventIds.filter((id) => !delivered.has(id));
  const total = o.eventIds.length;
  if (lost.length === 0) {
    evidence.push(`${total} of ${total} events delivered`);
  } else {
    reasons.push(
      `${lost.length} of ${total} events never delivered: ${lost.join(', ')}`,
    );
  }

  if (o.finalCircuit === 'closed') evidence.push('circuit closed at the end');
  else reasons.push(`the circuit ended ${o.finalCircuit}, not closed`);

  return verdict(evidence, reasons);
}

export interface WorkerKillObservations {
  eventId: string;
  /** The `webhook-id` the delivery must keep, `hash(event_id, endpoint_id)`. */
  deliveryId: string;
  /** How often the receiver saw that `webhook-id`. */
  receiverHits: number;
  attempts: readonly DemoAttempt[];
}

/**
 * Scene 2: a worker is killed while its call is open. The job comes back
 * because it was never acked, so the receiver sees the same `webhook-id`
 * again, and the delivery ends logged as a success: nothing is lost.
 */
export function judgeWorkerKillScene(o: WorkerKillObservations): SceneResult {
  const evidence: string[] = [];
  const reasons: string[] = [];

  // A single hit means the kill missed the call, so the scene showed nothing.
  if (o.receiverHits >= 2) {
    evidence.push(
      `the receiver saw webhook-id ${o.deliveryId} ${o.receiverHits} times: the call cut by the kill, then its redelivery`,
    );
  } else {
    reasons.push(
      `the receiver saw the delivery ${plural(o.receiverHits, 'time')}: the kill did not cut a call in flight`,
    );
  }

  const strangers = [
    ...new Set(
      o.attempts.map((a) => a.deliveryId).filter((id) => id !== o.deliveryId),
    ),
  ];
  if (strangers.length > 0) {
    reasons.push(
      `an attempt went out under another webhook-id: ${strangers.join(', ')}`,
    );
  }

  const succeeded = o.attempts.some(
    (a) => a.status === 'success' && a.deliveryId === o.deliveryId,
  );
  if (succeeded) evidence.push('the delivery was logged as a success');
  else reasons.push('the delivery was lost: no successful attempt');

  return verdict(evidence, reasons);
}

export interface IdempotencyObservations {
  firstEventId: string;
  /** The `event_id` returned for the same key and body sent again. */
  repeatEventId: string;
  /** The status for the same key with another body. */
  conflictStatus: number;
  /** How often the receiver got the event's delivery. */
  receiverHits: number;
  attempts: readonly DemoAttempt[];
}

/**
 * Scene 3: the same `Idempotency-Key` twice is one event and one delivery,
 * and the key reused for another body is refused.
 */
export function judgeIdempotencyScene(o: IdempotencyObservations): SceneResult {
  const evidence: string[] = [];
  const reasons: string[] = [];

  if (o.repeatEventId === o.firstEventId) {
    evidence.push(
      `the repeated key returned the same event_id ${o.firstEventId}`,
    );
  } else {
    reasons.push(
      `the repeated key created a second event: ${o.firstEventId}, then ${o.repeatEventId}`,
    );
  }

  if (o.conflictStatus === 422) {
    evidence.push('the same key with another body was refused with 422');
  } else {
    reasons.push(
      `the same key with another body answered ${o.conflictStatus}, not 422`,
    );
  }

  const deliveries = new Set(o.attempts.map((a) => a.deliveryId)).size;
  if (deliveries !== 1) reasons.push(`${deliveries} deliveries, not 1`);
  if (o.receiverHits !== 1) {
    reasons.push(`the receiver got it ${o.receiverHits} times, not once`);
  }
  if (deliveries === 1 && o.receiverHits === 1) {
    evidence.push('one delivery, received once');
  }

  return verdict(evidence, reasons);
}
