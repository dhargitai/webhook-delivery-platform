import { uuidV7Millis } from '@wdp/core';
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

/**
 * A worker the run stopped, as the host script logged it: when it issued the
 * stop and when the command returned. The signal lands somewhere in between,
 * and `docker kill` can take seconds to return after it has.
 */
export interface WorkerStop {
  from: Date;
  to: Date;
  signal: 'SIGKILL' | 'SIGTERM';
}

export interface FaultReportInput {
  run: { label: string; startedAt: Date; durationSeconds: number };
  ingest: {
    accepted: number;
    rateLimited: number;
    /** Sends still answered with neither `202` nor `429` after every try. */
    failed: number;
    /** Sends made again, with the same `Idempotency-Key`, after a failure. */
    resent: number;
    /** Why sends failed, every try counted. */
    failureReasons: Record<string, number>;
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
  resentSends: number;
  sendFailureReasons: Record<string, number>;
  stops: { from: string; to: string; signal: WorkerStop['signal'] }[];
  expectedDeliveries: number;
  /** Expected deliveries with at least one successful attempt. */
  delivered: number;
  deadLettered: { count: number; reasons: Record<string, number> };
  lost: { count: number; sample: FaultDelivery[] };
  unexpected: { count: number; sample: FaultDelivery[] };
  duplicates: {
    /** Repeats a `SIGKILL` explains: the PRD's at-least-once redelivery. */
    documented: number;
    /** Of those, the kill landed while the first copy's attempt ran. */
    duringAttempt: number;
    /**
     * The kill landed between attempts, while a worker held the job unlogged
     * (a park it had published but not acked), so both copies came later.
     */
    betweenAttempts: number;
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
  let duringAttempt = 0;
  let betweenAttempts = 0;
  const undocumented: DuplicateSample[] = [];
  for (const [key, attempts] of byDelivery) {
    if (!expectedKeys.has(key)) {
      const [first] = attempts;
      if (first !== undefined) unexpected.push(pick(first));
      continue;
    }
    const repeat = firstRepeat(attempts);
    if (repeat === null) continue;
    const explanation = explainByKill(
      repeat,
      forkWindowStart(repeat.first, attempts),
      input.stops,
      input.crashWindowMs,
    );
    if (explanation === 'during_attempt') duringAttempt += 1;
    else if (explanation === 'between_attempts') betweenAttempts += 1;
    else {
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
    resentSends: input.ingest.resent,
    sendFailureReasons: input.ingest.failureReasons,
    stops: input.stops.map((s) => ({
      from: s.from.toISOString(),
      to: s.to.toISOString(),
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
      documented: duringAttempt + betweenAttempts,
      duringAttempt,
      betweenAttempts,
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
 * When the job that forked could first have been in a worker's hands: the
 * delivery's last logged attempt before the repeated one, or for a first
 * attempt the event's acceptance, the time in its UUIDv7 id. Null when
 * neither is known, which leaves only the during-attempt explanation.
 */
function forkWindowStart(
  first: FaultAttempt,
  attempts: readonly FaultAttempt[],
): number | null {
  const earlier = attempts
    .filter((a) => a.attemptNo < first.attemptNo)
    .map((a) => a.ts.getTime());
  if (earlier.length > 0) return Math.max(...earlier);
  if (first.attemptNo !== 1) return null;
  try {
    return uuidV7Millis(first.eventId);
  } catch {
    // Not a UUIDv7: no acceptance time to bound the fork by.
    return null;
  }
}

/**
 * A worker that dies holding an unacked job loses it to redelivery, so the
 * delivery runs twice. Only a `SIGKILL` can do that: on a `SIGTERM` the
 * worker finishes and acks what it holds. The kill landed at some moment of
 * its window. If one such moment falls between the two copies, no later than
 * a crash window after the first, the kill cut the first copy's attempt.
 * Otherwise, if one falls between the fork window's start and the second
 * copy, it cut the job between attempts: published as a park, not yet acked.
 */
function explainByKill(
  { first, second }: Repeat,
  forkStart: number | null,
  stops: readonly WorkerStop[],
  crashWindowMs: number,
): 'during_attempt' | 'between_attempts' | null {
  const kills = stops.filter((stop) => stop.signal === 'SIGKILL');
  const firstAt = first.ts.getTime();
  const secondAt = second.ts.getTime();
  const during = kills.some(
    ({ from, to }) =>
      firstAt <= to.getTime() &&
      from.getTime() <= secondAt &&
      from.getTime() - firstAt <= crashWindowMs,
  );
  if (during) return 'during_attempt';
  if (forkStart === null) return null;
  const between = kills.some(
    ({ from, to }) => forkStart <= to.getTime() && from.getTime() <= secondAt,
  );
  return between ? 'between_attempts' : null;
}

function pick({ eventId, endpointId }: FaultDelivery): FaultDelivery {
  return { eventId, endpointId };
}

function countBy(values: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
}
