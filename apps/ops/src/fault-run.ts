import { createDatabase, LaneRouter } from '@wdp/core';
import { BrokerConnection, topologyNames } from '@wdp/messaging';
import { MongoClient } from 'mongodb';
import {
  describeError,
  parseFaultRunArgs,
  readDatabaseUrl,
  readFaultRunEnv,
} from './cli.js';
import type { FaultReport } from './fault-run/fault-report.js';
import { readStopLogFile, runFaultRun } from './fault-run/run-fault-run.js';
import { LoadApiClient } from './load-test/api-client.js';
import { systemClock } from './load-test/pacer.js';

// Run as `node dist/fault-run.js --label <name> [...]`, inside the Compose
// network, while the host script stops workers and logs each stop to the
// mounted stop log (`docs/load-tests/2026-12-17-fault/run.sh` does both).
// The JSON report goes to stdout and a summary to stderr. Exits 1 when the
// run fails its verdict.
async function main(): Promise<void> {
  const args = parseFaultRunArgs(process.argv.slice(2));
  const env = readFaultRunEnv(process.env);
  const databaseUrl = readDatabaseUrl(process.env);

  const db = createDatabase(databaseUrl);
  const mongo = new MongoClient(env.mongoUrl);
  const api = new LoadApiClient(env.apiUrl);
  const broker = await BrokerConnection.connect(env.rabbitmqUrl, (error) => {
    process.stderr.write(`broker error: ${describeError(error)}\n`);
  });
  const log = (line: string) => process.stderr.write(`${line}\n`);
  try {
    log(
      `Fault run "${args.label}": ${args.tenants} tenants at ${args.ratePerTenant}/s, fan-out ${args.fanout}, failing ${args.failRatio}, for ${args.durationSeconds} s...`,
    );
    const report = await runFaultRun(
      {
        db,
        attempts: mongo.db(env.mongoDb).collection('attempts'),
        api,
        broker,
        deadLetterQueue: topologyNames(env.brokerNamespace).deadLetterQueue,
        lanes: new LaneRouter(env.laneCount),
        clock: systemClock,
        receiverHits: () => readReceiverHits(env.receiverUrl),
        readStopLog: () => readStopLogFile(args.stopsPath),
        log,
      },
      { ...args, receiverBaseUrl: env.receiverUrl },
    );
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    log(summary(report));
    if (!report.verdict.pass) process.exitCode = 1;
  } finally {
    api.close();
    await broker.close();
    await mongo.close();
    await db.destroy();
  }
}

/** The mock receiver's request count so far, all runs and endpoints. */
async function readReceiverHits(receiverUrl: string): Promise<number> {
  const response = await fetch(new URL('/stats', receiverUrl));
  if (!response.ok) {
    throw new Error(`the receiver's /stats answered HTTP ${response.status}`);
  }
  const body: unknown = await response.json();
  const received: unknown =
    typeof body === 'object' && body !== null
      ? Reflect.get(body, 'received')
      : undefined;
  if (typeof received !== 'number') {
    throw new Error("the receiver's /stats has no numeric received");
  }
  return received;
}

function summary(report: FaultReport): string {
  const kills = report.stops.filter((s) => s.signal === 'SIGKILL').length;
  return [
    '',
    `accepted events       ${report.accepted} (${report.resentSends} resent, ${report.failedSends} failed)`,
    `expected deliveries   ${report.expectedDeliveries}`,
    `delivered             ${report.delivered}`,
    `dead-lettered         ${report.deadLettered.count}`,
    `lost                  ${report.lost.count}`,
    `unexpected            ${report.unexpected.count}`,
    `repeats, documented   ${report.duplicates.documented} (${report.duplicates.duringAttempt} during an attempt, ${report.duplicates.betweenAttempts} between attempts)`,
    `repeats, undocumented ${report.duplicates.undocumented}`,
    `worker stops          ${report.stops.length} (${kills} SIGKILL)`,
    `receiver hits         ${report.receiver.hits} (logged calls ${report.receiver.loggedCalls})`,
    `verdict               ${report.verdict.pass ? 'PASS' : `FAIL: ${report.verdict.reasons.join('; ')}`}`,
    '',
  ].join('\n');
}

main().catch((error: unknown) => {
  process.stderr.write(`Fault run failed: ${describeError(error)}\n`);
  process.exitCode = 1;
});
