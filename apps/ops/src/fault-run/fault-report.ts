import { deliveryKey } from '../load-test/early-attempts.js';

/** Task 45's floor: a correctness claim needs at least this many events. */
const MIN_ACCEPTED = 10_000;
const SAMPLE_SIZE = 10;

/** One delivery an accepted event must produce: the event to one endpoint. */
export interface FaultDelivery {
  eventId: string;
  endpointId: string;
}

/** One document of the attempt log, any attempt number. */
export interface FaultAttempt extends FaultDelivery {
  attemptNo: number;
  status: 'success' | 'failure';
  /** When the attempt started. */
  ts: Date;
  /** Whether it called the receiver (a `circuit_open` failure made no call). */
  called: boolean;
}

export interface DeadLetter extends FaultDelivery {
  /** The `x-failure-reason` it was dead-lettered with. */
  reason: string;
}

/** A worker the run stopped, as the host script logged it. */
export interface WorkerStop {
  at: Date;
  signal: 'SIGKILL' | 'SIGTERM';
}

export interface FaultReportInput {
  run: { label: string; startedAt: Date; durationSeconds: number };
  ingest: {
    accepted: number;
    rateLimited: number;
    /** Sends answered with neither `202` nor `429`, or not answered. */
    failed: number;
  };
  expected: readonly FaultDelivery[];
  /** Every attempt the run's tenants made, of every attempt number. */
  attempts: readonly FaultAttempt[];
  deadLetters: readonly DeadLetter[];
  stops: readonly WorkerStop[];
  /** What the receiver counted; a call cut short by a kill is never logged. */
  receiverHits: number;
  /**
   * How long before a `SIGKILL` an attempt can have started and still be
   * unacked when it lands: the HTTP timeout plus the log write and the retry
   * confirm that come before the ack.
   */
  crashWindowMs: number;
}

/** The first attempt number a delivery logged twice, and its two copies. */
export interface DuplicateSample extends FaultDelivery {
  attemptNo: number;
  firstAt: string;
  secondAt: string;
}

export interface FaultReport {
  run: { label: string; startedAt: string; durationSeconds: number };
  accepted: number;
  rateLimited: number;
  failedSends: number;
  stops: { at: string; signal: WorkerStop['signal'] }[];
  expectedDeliveries: number;
  /** Expected deliveries with at least one successful attempt. */
  delivered: number;
  deadLettered: { count: number; reasons: Record<string, number> };
  lost: { count: number; sample: FaultDelivery[] };
  unexpected: { count: number; sample: FaultDelivery[] };
  duplicates: {
    /** Repeats a `SIGKILL` explains: the PRD's at-least-once redelivery. */
    documented: number;
    undocumented: number;
    undocumentedSample: DuplicateSample[];
  };
  receiver: { hits: number; loggedCalls: number };
  verdict: { pass: boolean; reasons: string[] };
}

/**
 * Judges a fault-injection run from its own data: every expected delivery
 * must end in a success or a dead letter, nothing unexpected may be attempted,
 * and every attempt logged twice must be explained by a worker killed while
 * it held the job.
 */
export function buildFaultReport(input: FaultReportInput): FaultReport {
  const expectedKeys = new Set(
    input.expected.map((d) => deliveryKey(d.eventId, d.endpointId)),
  );
  const byDelivery = groupByDelivery(input.attempts);
  const deadKeys = new Set(
    input.deadLetters.map((d) => deliveryKey(d.eventId, d.endpointId)),
  );

  let delivered = 0;
  const lost: FaultDelivery[] = [];
  for (const expected of input.expected) {
    const attempts = byDelivery.get(
      deliveryKey(expected.eventId, expected.endpointId),
    );
    if (attempts?.some((a) => a.status === 'success')) delivered += 1;
    else if (
      !deadKeys.has(deliveryKey(expected.eventId, expected.endpointId))
    ) {
      lost.push(pick(expected));
    }
  }

  const unexpected: FaultDelivery[] = [];
  let documented = 0;
  const undocumented: DuplicateSample[] = [];
  for (const [key, attempts] of byDelivery) {
    if (!expectedKeys.has(key)) {
      const [first] = attempts;
      if (first !== undefined) unexpected.push(pick(first));
      continue;
    }
    const repeat = firstRepeat(attempts);
    if (repeat === null) continue;
    if (explainedByKill(repeat, input.stops, input.crashWindowMs)) {
      documented += 1;
    } else {
      undocumented.push({
        ...pick(repeat.first),
        attemptNo: repeat.first.attemptNo,
        firstAt: repeat.first.ts.toISOString(),
        secondAt: repeat.second.ts.toISOString(),
      });
    }
  }

  const reasons: string[] = [];
  if (input.ingest.accepted < MIN_ACCEPTED) {
    reasons.push(
      `only ${input.ingest.accepted} events accepted, at least ${MIN_ACCEPTED} needed`,
    );
  }
  if (input.ingest.failed > 0) {
    reasons.push(
      `${input.ingest.failed} sends failed, so their events may be accepted but not expected`,
    );
  }
  if (lost.length > 0) reasons.push(`${lost.length} deliveries lost`);
  if (unexpected.length > 0) {
    reasons.push(
      `${unexpected.length} deliveries attempted that the run never expected`,
    );
  }
  if (undocumented.length > 0) {
    reasons.push(
      `${undocumented.length} deliveries repeated with no worker crash to explain it`,
    );
  }

  return {
    run: {
      label: input.run.label,
      startedAt: input.run.startedAt.toISOString(),
      durationSeconds: input.run.durationSeconds,
    },
    accepted: input.ingest.accepted,
    rateLimited: input.ingest.rateLimited,
    failedSends: input.ingest.failed,
    stops: input.stops.map((s) => ({
      at: s.at.toISOString(),
      signal: s.signal,
    })),
    expectedDeliveries: input.expected.length,
    delivered,
    deadLettered: {
      count: input.deadLetters.length,
      reasons: countBy(input.deadLetters.map((d) => d.reason)),
    },
    lost: { count: lost.length, sample: lost.slice(0, SAMPLE_SIZE) },
    unexpected: {
      count: unexpected.length,
      sample: unexpected.slice(0, SAMPLE_SIZE),
    },
    duplicates: {
      documented,
      undocumented: undocumented.length,
      undocumentedSample: undocumented.slice(0, SAMPLE_SIZE),
    },
    receiver: {
      hits: input.receiverHits,
      loggedCalls: input.attempts.filter((a) => a.called).length,
    },
    verdict: { pass: reasons.length === 0, reasons },
  };
}

function groupByDelivery(
  attempts: readonly FaultAttempt[],
): Map<string, FaultAttempt[]> {
  const groups = new Map<string, FaultAttempt[]>();
  for (const attempt of attempts) {
    const key = deliveryKey(attempt.eventId, attempt.endpointId);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [attempt]);
    else group.push(attempt);
  }
  return groups;
}

interface Repeat {
  first: FaultAttempt;
  second: FaultAttempt;
}

/**
 * The lowest attempt number logged more than once, with its two earliest
 * copies. A kill between the retry's confirm and the ack forks a delivery:
 * the attempt runs again and its retry runs too, so later numbers repeat as a
 * consequence and only the first repeat says what happened.
 */
function firstRepeat(attempts: readonly FaultAttempt[]): Repeat | null {
  const byNo = new Map<number, FaultAttempt[]>();
  for (const attempt of attempts) {
    byNo.set(attempt.attemptNo, [
      ...(byNo.get(attempt.attemptNo) ?? []),
      attempt,
    ]);
  }
  const repeated = [...byNo.entries()]
    .filter(([, copies]) => copies.length > 1)
    .sort(([a], [b]) => a - b);
  const [lowest] = repeated;
  if (lowest === undefined) return null;
  const [first, second] = [...lowest[1]].sort(
    (a, b) => a.ts.getTime() - b.ts.getTime(),
  );
  if (first === undefined || second === undefined) return null;
  return { first, second };
}

/**
 * A worker that dies holding an unacked job loses it to redelivery, so the
 * attempt it had started runs again. Only a `SIGKILL` can do that: on a
 * `SIGTERM` the worker finishes and acks what it holds.
 */
function explainedByKill(
  { first, second }: Repeat,
  stops: readonly WorkerStop[],
  crashWindowMs: number,
): boolean {
  return stops.some((stop) => {
    if (stop.signal !== 'SIGKILL') return false;
    const killAt = stop.at.getTime();
    return (
      first.ts.getTime() <= killAt &&
      killAt <= second.ts.getTime() &&
      killAt - first.ts.getTime() <= crashWindowMs
    );
  });
}

function pick({ eventId, endpointId }: FaultDelivery): FaultDelivery {
  return { eventId, endpointId };
}

function countBy(values: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
}
