import { readFile } from 'node:fs/promises';
import type { Database, LaneRouter } from '@wdp/core';
import type { BrokerConnection } from '@wdp/messaging';
import type { Kysely } from 'kysely';
import type { Collection, Document } from 'mongodb';
import type { LoadApiClient } from '../load-test/api-client.js';
import { type PacerClock, runOpenLoop } from '../load-test/pacer.js';
import { eventTypeFor, planScenario } from '../load-test/scenario.js';
import {
  type PreparedEndpoint,
  type PreparedScenario,
  setUpScenario,
} from '../load-test/setup.js';
import { readDeadLetters } from './dead-letters.js';
import { readFaultAttempts } from './fault-attempts.js';
import { sendWithRetries } from './send-with-retries.js';
import {
  buildFaultReport,
  type FaultDelivery,
  type FaultReport,
} from './fault-report.js';
import { isSettled } from './settle.js';
import { parseStops } from './stops.js';

/** The worker's 10 s HTTP timeout, plus the log write and confirm before an ack. */
const CRASH_WINDOW_MS = 15_000;
const SETTLE_POLL_MS = 2_000;
/** As in the load test: past this many seconds of unanswered sends, drop. */
const OUTSTANDING_SECONDS = 4;
/** How often one event is sent, under one `Idempotency-Key`, before it counts as failed. */
const SEND_TRIES = 3;

export interface FaultRunDeps {
  db: Kysely<Database>;
  attempts: Collection<Document>;
  api: LoadApiClient;
  broker: BrokerConnection;
  deadLetterQueue: string;
  lanes: LaneRouter;
  clock: PacerClock;
  /** The mock receiver's request count, read from its `GET /stats`. */
  receiverHits: () => Promise<number>;
  /** Reads the host script's stop log; empty while it has written nothing. */
  readStopLog: () => Promise<string>;
  log: (line: string) => void;
}

export interface FaultRunOptions {
  label: string;
  durationSeconds: number;
  tenants: number;
  ratePerTenant: number;
  fanout: number;
  failRatio: number;
  drainSeconds: number;
  receiverBaseUrl: string;
}

/**
 * One fault-injection run: fresh tenants whose endpoints fail a share of
 * requests, load for the duration while the host script stops workers, a
 * wait until every delivery has its outcome, then the judgement.
 */
export async function runFaultRun(
  deps: FaultRunDeps,
  options: FaultRunOptions,
): Promise<FaultReport> {
  const prepared = await setUpScenario(
    deps,
    planScenario({
      label: options.label,
      tenants: options.tenants,
      ratePerTenant: options.ratePerTenant,
      fanout: options.fanout,
      // No noisy traffic: this run is about crashes, not isolation.
      noisyRate: 0,
      victimFailRatio: options.failRatio,
      receiverBaseUrl: options.receiverBaseUrl,
    }),
  );
  try {
    return await loadAndJudge(deps, options, prepared);
  } finally {
    // Every delivery is settled or the drain gave up; either way the run's
    // endpoints are done with, and a deleted endpoint's leftovers are skipped.
    for (const tenant of [prepared.noisy, ...prepared.victims]) {
      for (const endpoint of tenant.endpoints) {
        await deps.api.deleteEndpoint(tenant.apiKey, endpoint.id);
      }
    }
  }
}

async function loadAndJudge(
  deps: FaultRunDeps,
  options: FaultRunOptions,
  prepared: PreparedScenario,
): Promise<FaultReport> {
  const { api, clock } = deps;
  const hitsBefore = await deps.receiverHits();
  const startedAt = new Date();
  const expected: FaultDelivery[] = [];
  const failureReasons: Record<string, number> = {};
  const ingest = {
    accepted: 0,
    rateLimited: 0,
    failed: 0,
    resent: 0,
    failureReasons,
  };

  deps.log(`load started at ${startedAt.toISOString()}`);
  const results = await Promise.all(
    prepared.victims.map((tenant) => {
      const endpointsByType = groupByType(tenant.endpoints);
      return runOpenLoop({
        ratePerSecond: tenant.plan.ratePerSecond,
        maxOutstanding: tenant.plan.ratePerSecond * OUTSTANDING_SECONDS,
        durationSeconds: options.durationSeconds,
        clock,
        send: async (index) => {
          const type = eventTypeFor(tenant.plan, index);
          // Unique per tenant and run, which is the scope the API keys it by.
          const { result, failures } = await sendWithRetries(
            (key) => api.sendEvent(tenant.apiKey, type, key),
            `fault-${options.label}-${index}`,
            SEND_TRIES,
          );
          for (const reason of failures) {
            ingest.failureReasons[reason] =
              (ingest.failureReasons[reason] ?? 0) + 1;
          }
          ingest.resent +=
            result.kind === 'failed' ? failures.length - 1 : failures.length;
          if (result.kind === 'accepted') {
            ingest.accepted += 1;
            for (const endpoint of endpointsByType.get(type) ?? []) {
              expected.push({
                eventId: result.eventId,
                endpointId: endpoint.id,
              });
            }
          } else if (result.kind === 'rate_limited') {
            ingest.rateLimited += 1;
          } else {
            ingest.failed += 1;
          }
        },
      });
    }),
  );
  const dropped = results.reduce((n, r) => n + r.dropped, 0);
  deps.log(
    `load done: ${ingest.accepted} accepted, ${ingest.resent} resent, ${ingest.failed} failed, ${dropped} dropped; waiting for ${expected.length} deliveries to settle`,
  );

  const tenantIds = prepared.victims.map((t) => t.tenantId);
  const deadline = clock.now() + options.drainSeconds * 1_000;
  let attempts = await readFaultAttempts(deps.attempts, {
    tenantIds,
    since: startedAt,
  });
  let stopLog = parseStops(await deps.readStopLog());
  while (
    !isSettled({ expected, attempts, stopsDone: stopLog.done }) &&
    clock.now() < deadline
  ) {
    await clock.sleep(SETTLE_POLL_MS);
    attempts = await readFaultAttempts(deps.attempts, {
      tenantIds,
      since: startedAt,
    });
    stopLog = parseStops(await deps.readStopLog());
  }
  if (!stopLog.done) {
    deps.log('the stop log never said "done"; judging the stops it holds');
  }

  const { deadLetters, notJobs } = await readDeadLetters(
    deps.broker,
    deps.deadLetterQueue,
    { tenantIds },
  );
  if (notJobs > 0) {
    deps.log(`the DLQ also holds ${notJobs} messages that are no delivery job`);
  }

  return buildFaultReport({
    run: {
      label: options.label,
      startedAt,
      durationSeconds: options.durationSeconds,
    },
    ingest,
    expected,
    attempts,
    deadLetters,
    stops: stopLog.stops,
    receiverHits: (await deps.receiverHits()) - hitsBefore,
    crashWindowMs: CRASH_WINDOW_MS,
  });
}

/** Reads a stop log file, which does not exist until the first stop. */
export async function readStopLogFile(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error instanceof Error && Reflect.get(error, 'code') === 'ENOENT') {
      return '';
    }
    throw error;
  }
}

function groupByType(
  endpoints: readonly PreparedEndpoint[],
): Map<string, PreparedEndpoint[]> {
  const byType = new Map<string, PreparedEndpoint[]>();
  for (const endpoint of endpoints) {
    for (const type of endpoint.eventTypes) {
      byType.set(type, [...(byType.get(type) ?? []), endpoint]);
    }
  }
  return byType;
}
