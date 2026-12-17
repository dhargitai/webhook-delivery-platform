import { describe, expect, it } from 'vitest';
import {
  buildFaultReport,
  type FaultAttempt,
  type FaultReportInput,
  type WorkerStop,
} from './fault-report.js';

const T0 = Date.UTC(2026, 11, 17, 12, 0, 0);
const at = (ms: number) => new Date(T0 + ms);

const CRASH_WINDOW_MS = 15_000;

const delivery = (n: number, endpointId = 'ep-1') => ({
  eventId: `event-${n}`,
  endpointId,
});

/** An attempt of delivery `n`, started `ms` after T0. */
const attempt = (
  n: number,
  ms: number,
  overrides: Partial<FaultAttempt> = {},
): FaultAttempt => ({
  ...delivery(n),
  attemptNo: 1,
  status: 'success',
  ts: at(ms),
  called: true,
  ...overrides,
});

const sigkill = (ms: number): WorkerStop => ({
  at: at(ms),
  signal: 'SIGKILL',
});
const sigterm = (ms: number): WorkerStop => ({
  at: at(ms),
  signal: 'SIGTERM',
});

/** Two deliveries, each succeeding at once, 10,000 events accepted. */
function cleanInput(
  overrides: Partial<FaultReportInput> = {},
): FaultReportInput {
  return {
    run: { label: 'test', startedAt: at(0), durationSeconds: 150 },
    ingest: { accepted: 10_000, rateLimited: 0, failed: 0 },
    expected: [delivery(1), delivery(2)],
    attempts: [attempt(1, 100), attempt(2, 200)],
    deadLetters: [],
    stops: [],
    receiverHits: 2,
    crashWindowMs: CRASH_WINDOW_MS,
    ...overrides,
  };
}

describe('buildFaultReport', () => {
  it('passes a run where every expected delivery succeeded once', () => {
    const report = buildFaultReport(cleanInput());

    expect(report.verdict).toEqual({ pass: true, reasons: [] });
    expect(report.expectedDeliveries).toBe(2);
    expect(report.delivered).toBe(2);
    expect(report.lost.count).toBe(0);
    expect(report.duplicates).toEqual({
      documented: 0,
      undocumented: 0,
      undocumentedSample: [],
    });
  });

  it('counts a delivery with no success and no dead letter as lost', () => {
    const report = buildFaultReport(
      cleanInput({
        attempts: [attempt(1, 100), attempt(2, 200, { status: 'failure' })],
      }),
    );

    expect(report.lost).toEqual({ count: 1, sample: [delivery(2)] });
    expect(report.verdict.pass).toBe(false);
    expect(report.verdict.reasons).toContain('1 deliveries lost');
  });

  it('counts a delivery with no attempt at all as lost', () => {
    const report = buildFaultReport(
      cleanInput({ attempts: [attempt(1, 100)] }),
    );

    expect(report.lost.count).toBe(1);
    expect(report.verdict.pass).toBe(false);
  });

  it('does not count a dead-lettered delivery as lost, and reports its reason', () => {
    const report = buildFaultReport(
      cleanInput({
        attempts: [
          attempt(1, 100),
          attempt(2, 200, { status: 'failure', attemptNo: 8 }),
        ],
        deadLetters: [{ ...delivery(2), reason: 'http_error: HTTP 500' }],
      }),
    );

    expect(report.lost.count).toBe(0);
    expect(report.deadLettered).toEqual({
      count: 1,
      reasons: { 'http_error: HTTP 500': 1 },
    });
    expect(report.verdict.pass).toBe(true);
  });

  it('counts a delivery that succeeded on a retry as delivered', () => {
    const report = buildFaultReport(
      cleanInput({
        attempts: [
          attempt(1, 100),
          attempt(2, 200, { status: 'failure' }),
          attempt(2, 300, { attemptNo: 2 }),
        ],
        receiverHits: 3,
      }),
    );

    expect(report.delivered).toBe(2);
    expect(report.lost.count).toBe(0);
    expect(report.duplicates.documented + report.duplicates.undocumented).toBe(
      0,
    );
    expect(report.verdict.pass).toBe(true);
  });

  it('fails on an attempt for a delivery the run never expected', () => {
    const report = buildFaultReport(
      cleanInput({
        attempts: [attempt(1, 100), attempt(2, 200), attempt(3, 300)],
      }),
    );

    expect(report.unexpected).toEqual({ count: 1, sample: [delivery(3)] });
    expect(report.verdict.pass).toBe(false);
    expect(report.verdict.reasons).toContain(
      '1 deliveries attempted that the run never expected',
    );
  });

  it('documents a repeated attempt whose copies straddle a SIGKILL', () => {
    const report = buildFaultReport(
      cleanInput({
        attempts: [attempt(1, 100), attempt(1, 5_000), attempt(2, 200)],
        stops: [sigkill(1_000)],
      }),
    );

    expect(report.duplicates).toEqual({
      documented: 1,
      undocumented: 0,
      undocumentedSample: [],
    });
    expect(report.verdict.pass).toBe(true);
  });

  it('counts a delivery forked by a kill between retry publish and ack once', () => {
    // Attempt 1 failed, its retry was confirmed, then the worker died before
    // the ack: attempt 1 runs again and attempt 2 runs too, and both succeed.
    const report = buildFaultReport(
      cleanInput({
        attempts: [
          attempt(1, 100, { status: 'failure' }),
          attempt(1, 2_000),
          attempt(1, 2_100, { attemptNo: 2 }),
          attempt(2, 200),
        ],
        stops: [sigkill(500)],
        receiverHits: 4,
      }),
    );

    expect(report.duplicates.documented).toBe(1);
    expect(report.duplicates.undocumented).toBe(0);
    expect(report.verdict.pass).toBe(true);
  });

  it.each([
    ['with no stop at all', []],
    ['around a SIGTERM, which finishes its jobs', [sigterm(1_000)]],
    ['when the SIGKILL came before the first copy', [sigkill(50)]],
    [
      'when the SIGKILL came after both copies',
      [sigkill(5_000 + CRASH_WINDOW_MS + 2)],
    ],
    [
      'when the SIGKILL came later than a crash window after the first copy',
      [sigkill(100 + CRASH_WINDOW_MS + 1)],
    ],
  ])('fails on a repeated attempt %s', (_name, stops: WorkerStop[]) => {
    const report = buildFaultReport(
      cleanInput({
        attempts: [
          attempt(1, 100),
          attempt(1, 5_000 + CRASH_WINDOW_MS + 1),
          attempt(2, 200),
        ],
        stops,
      }),
    );

    expect(report.duplicates.documented).toBe(0);
    expect(report.duplicates.undocumented).toBe(1);
    expect(report.duplicates.undocumentedSample).toEqual([
      {
        ...delivery(1),
        attemptNo: 1,
        firstAt: at(100).toISOString(),
        secondAt: at(5_000 + CRASH_WINDOW_MS + 1).toISOString(),
      },
    ]);
    expect(report.verdict.pass).toBe(false);
    expect(report.verdict.reasons).toContain(
      '1 deliveries repeated with no worker crash to explain it',
    );
  });

  it('fails a run with fewer than 10,000 accepted events', () => {
    const report = buildFaultReport(
      cleanInput({ ingest: { accepted: 9_999, rateLimited: 0, failed: 0 } }),
    );

    expect(report.verdict.pass).toBe(false);
    expect(report.verdict.reasons).toContain(
      'only 9999 events accepted, at least 10000 needed',
    );
  });

  it('invalidates a run with a failed send, whose event may have been accepted', () => {
    const report = buildFaultReport(
      cleanInput({ ingest: { accepted: 10_000, rateLimited: 0, failed: 1 } }),
    );

    expect(report.verdict.pass).toBe(false);
    expect(report.verdict.reasons).toContain(
      '1 sends failed, so their events may be accepted but not expected',
    );
  });

  it('reports the receiver hits next to the logged calls, without judging them', () => {
    const report = buildFaultReport(
      cleanInput({
        attempts: [
          attempt(1, 100),
          attempt(2, 200, { status: 'failure', called: false }),
          attempt(2, 300, { attemptNo: 2 }),
        ],
        receiverHits: 5,
      }),
    );

    expect(report.receiver).toEqual({ hits: 5, loggedCalls: 2 });
    expect(report.verdict.pass).toBe(true);
  });

  it('keeps the stops in the report, for reading the run back', () => {
    const report = buildFaultReport(
      cleanInput({ stops: [sigkill(1_000), sigterm(2_000)] }),
    );

    expect(report.stops).toEqual([
      { at: at(1_000).toISOString(), signal: 'SIGKILL' },
      { at: at(2_000).toISOString(), signal: 'SIGTERM' },
    ]);
  });
});
