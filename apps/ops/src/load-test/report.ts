import type { EarlyAttempt } from './early-attempts.js';
import { type LatencySummary, summarize } from './percentiles.js';
import { uuidV7Millis } from './uuid-v7-time.js';

/** The PRD's first-attempt SLA (p99) and the task's ingest target. */
const SLA_P99_MS = 5_000;
const MIN_ACCEPTED_PER_SECOND = 500;
const MISSING_SAMPLE_SIZE = 10;
/**
 * How far the generator may fall behind its schedule. Beyond it the offered
 * load was not the planned one, and the run measured the generator.
 */
const MAX_GENERATOR_LAG_MS = 250;

/** One delivery a victim tenant's accepted event must produce. */
export interface ExpectedDelivery {
  eventId: string;
  endpointId: string;
  /** Whether its endpoint shares a fresh lane with the hanging endpoint. */
  onHangingLane: boolean;
}

export interface ReportInput {
  run: { label: string; startedAt: Date; durationSeconds: number };
  ingest: {
    /** `202`s of every tenant, the noisy one's included. */
    accepted: number;
    noisyRateLimited: number;
    /** A victim never should be: its rate is set under the ingest limit. */
    victimRateLimited: number;
    /** Victim sends answered with neither `202` nor `429`, or not answered. */
    failed: number;
    /** Sends the generator dropped while too many were unanswered. */
    victimDropped: number;
    noisyDropped: number;
  };
  /** The pacers' worst lag behind schedule. */
  generatorMaxLagMs: number;
  expected: readonly ExpectedDelivery[];
  /** The run tenants' first and second attempts. */
  attempts: readonly EarlyAttempt[];
  /** The longest a first retry waits by its schedule: tier 1, top jitter bucket. */
  retryWindowMs: number;
}

/**
 * How the first retries of victim deliveries came round. Informational: the
 * PRD sets no SLA for retries, so this never fails a run.
 */
export interface RetrySummary {
  /** Victim deliveries whose first attempt failed and whose retry started. */
  measured: number;
  /** Victim deliveries whose first attempt failed and that had no retry. */
  missing: number;
  /** From the first attempt's start to the retry's. */
  gap: LatencySummary;
  /** The gap beyond the retry window: time spent queued behind other work. */
  lateness: LatencySummary;
}

export interface LoadReport {
  run: { label: string; startedAt: string; durationSeconds: number };
  acceptedPerSecond: number;
  noisyRateLimited: number;
  victimRateLimited: number;
  failed: number;
  victimDropped: number;
  noisyDropped: number;
  generatorMaxLagMs: number;
  hangingLane: LatencySummary;
  otherLanes: LatencySummary;
  retries: RetrySummary;
  missing: number;
  missingSample: ExpectedDelivery[];
  verdict: { pass: boolean; reasons: string[] };
}

const key = (eventId: string, endpointId: string) => `${eventId}|${endpointId}`;

/**
 * Judges a run. A delivery's latency is from its event's acceptance (the time
 * in its UUIDv7) to the start of its first attempt, so time spent parked by
 * the limiter or the breaker counts. Victims on the hanging endpoint's lane
 * are summarised apart from the rest, so a blended p99 cannot hide a stalled
 * lane, and an accepted delivery that never had an attempt fails the run
 * rather than vanishing from the percentiles.
 */
export function buildReport(input: ReportInput): LoadReport {
  // Earliest attempt per delivery and number: at-least-once delivery can log
  // the same attempt twice when a worker dies before its ack.
  const firstAt = earliestByDelivery(input.attempts, 1);
  const retryAt = earliestByDelivery(input.attempts, 2);

  const hangingLatencies: number[] = [];
  const otherLatencies: number[] = [];
  const missing: ExpectedDelivery[] = [];
  for (const delivery of input.expected) {
    const first = firstAt.get(key(delivery.eventId, delivery.endpointId));
    if (first === undefined) {
      missing.push(delivery);
      continue;
    }
    const latency = first.ts.getTime() - uuidV7Millis(delivery.eventId);
    (delivery.onHangingLane ? hangingLatencies : otherLatencies).push(latency);
  }

  const retries = summarizeRetries(
    input.expected,
    firstAt,
    retryAt,
    input.retryWindowMs,
  );
  const hangingLane = summarize(hangingLatencies);
  const otherLanes = summarize(otherLatencies);
  const acceptedPerSecond = input.ingest.accepted / input.run.durationSeconds;

  const reasons: string[] = [];
  if (hangingLane.p99 === null) {
    reasons.push(
      "no delivery on the hanging endpoint's lane was measured, so its isolation is unproven",
    );
  } else if (hangingLane.p99 > SLA_P99_MS) {
    reasons.push(
      `p99 on the hanging endpoint's lane is ${hangingLane.p99} ms, above ${SLA_P99_MS} ms`,
    );
  }
  if (otherLanes.p99 !== null && otherLanes.p99 > SLA_P99_MS) {
    reasons.push(
      `p99 on the other lanes is ${otherLanes.p99} ms, above ${SLA_P99_MS} ms`,
    );
  }
  if (acceptedPerSecond < MIN_ACCEPTED_PER_SECOND) {
    reasons.push(
      `${round(acceptedPerSecond)} accepted events/s, below ${MIN_ACCEPTED_PER_SECOND}`,
    );
  }
  if (input.generatorMaxLagMs > MAX_GENERATOR_LAG_MS) {
    reasons.push(
      `the generator fell ${input.generatorMaxLagMs} ms behind its schedule (over ${MAX_GENERATOR_LAG_MS} ms), so the run measured the generator, not the platform`,
    );
  }
  if (input.ingest.victimDropped > 0) {
    reasons.push(
      `${input.ingest.victimDropped} victim ${plural(input.ingest.victimDropped, 'event', 'events')} could not be sent: the API left too many requests unanswered`,
    );
  }
  if (input.ingest.failed > 0) {
    reasons.push(
      `${input.ingest.failed} victim ${plural(input.ingest.failed, 'send', 'sends')} failed`,
    );
  }
  if (input.ingest.victimRateLimited > 0) {
    reasons.push(
      `victims were rate limited ${input.ingest.victimRateLimited} ${plural(input.ingest.victimRateLimited, 'time', 'times')}`,
    );
  }
  if (missing.length > 0) {
    reasons.push(
      `${missing.length} accepted ${plural(missing.length, 'delivery', 'deliveries')} had no first attempt`,
    );
  }

  return {
    run: {
      label: input.run.label,
      startedAt: input.run.startedAt.toISOString(),
      durationSeconds: input.run.durationSeconds,
    },
    acceptedPerSecond: round(acceptedPerSecond),
    noisyRateLimited: input.ingest.noisyRateLimited,
    victimRateLimited: input.ingest.victimRateLimited,
    failed: input.ingest.failed,
    victimDropped: input.ingest.victimDropped,
    noisyDropped: input.ingest.noisyDropped,
    generatorMaxLagMs: input.generatorMaxLagMs,
    hangingLane,
    otherLanes,
    retries,
    missing: missing.length,
    missingSample: missing.slice(0, MISSING_SAMPLE_SIZE),
    verdict: { pass: reasons.length === 0, reasons },
  };
}

/** The run as the README's results table shows it. */
export function formatMarkdown(report: LoadReport): string {
  const cell = (value: number | null) => (value === null ? '–' : String(value));
  const row = (name: string, s: LatencySummary) =>
    `| ${name} | ${s.count} | ${cell(s.p50)} | ${cell(s.p95)} | ${cell(s.p99)} | ${cell(s.max)} |`;
  return [
    `Run "${report.run.label}", ${report.run.durationSeconds} s from ${report.run.startedAt}`,
    '',
    `Accepted events/s: ${report.acceptedPerSecond}`,
    `Noisy tenant rate limited (429): ${report.noisyRateLimited}`,
    `Victims rate limited (429): ${report.victimRateLimited}`,
    `Failed victim sends: ${report.failed}`,
    `Dropped sends: victims ${report.victimDropped}, noisy tenant ${report.noisyDropped}`,
    `Generator max lag: ${report.generatorMaxLagMs} ms`,
    `Missing deliveries: ${report.missing}`,
    '',
    '| Victim deliveries | Count | p50 ms | p95 ms | p99 ms | Max ms |',
    '| --- | --- | --- | --- | --- | --- |',
    row("Hanging endpoint's lane", report.hangingLane),
    row('Other lanes', report.otherLanes),
    '',
    `Retries: ${report.retries.measured} measured, ${report.retries.missing} missing; late by p50 ${cell(report.retries.lateness.p50)}, p99 ${cell(report.retries.lateness.p99)}, max ${cell(report.retries.lateness.max)} ms; gap p99 ${cell(report.retries.gap.p99)} ms`,
    '',
    `Verdict: ${report.verdict.pass ? 'PASS' : 'FAIL'}`,
    ...report.verdict.reasons.map((reason) => `- ${reason}`),
    '',
  ].join('\n');
}

function earliestByDelivery(
  attempts: readonly EarlyAttempt[],
  attemptNo: 1 | 2,
): Map<string, EarlyAttempt> {
  const earliest = new Map<string, EarlyAttempt>();
  for (const attempt of attempts) {
    if (attempt.attemptNo !== attemptNo) continue;
    const k = key(attempt.eventId, attempt.endpointId);
    const seen = earliest.get(k);
    if (seen === undefined || attempt.ts < seen.ts) earliest.set(k, attempt);
  }
  return earliest;
}

/**
 * Only expected deliveries whose earliest first attempt failed are retries
 * of the run's own making; anything else in the log is another tenant's.
 */
function summarizeRetries(
  expected: readonly ExpectedDelivery[],
  firstAt: ReadonlyMap<string, EarlyAttempt>,
  retryAt: ReadonlyMap<string, EarlyAttempt>,
  windowMs: number,
): RetrySummary {
  const gaps: number[] = [];
  let missing = 0;
  for (const delivery of expected) {
    const k = key(delivery.eventId, delivery.endpointId);
    const first = firstAt.get(k);
    if (first?.status !== 'failure') continue;
    const retry = retryAt.get(k);
    if (retry === undefined) {
      missing += 1;
      continue;
    }
    gaps.push(retry.ts.getTime() - first.ts.getTime());
  }
  return {
    measured: gaps.length,
    missing,
    gap: summarize(gaps),
    // A retry within its window waited only for its schedule.
    lateness: summarize(gaps.map((gap) => Math.max(0, gap - windowMs))),
  };
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}
