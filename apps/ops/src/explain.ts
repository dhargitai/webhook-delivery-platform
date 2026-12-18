import { attemptLogQuery } from '@wdp/core';
import { type Collection, type Document, MongoClient } from 'mongodb';
import { describeError, parseExplainArgs, readExplainEnv } from './cli.js';
import { explainCases, type LogSample } from './explain/cases.js';
import { summarizePlan } from './explain/plan-summary.js';

// How far down the sampled endpoint's log the cursor cases start.
const CURSOR_DEPTH = 10;

// Run as `node dist/explain.js [--tenant <id>]` inside the Compose network
// (`docker compose run --rm explain`): it explains every query
// `GET /v1/attempts` can send against the stack's own attempt log. The JSON
// report goes to stdout and a table to stderr. Exits 1 when a query is not
// served by an index scan alone, without a sort stage.
async function main(): Promise<void> {
  const args = parseExplainArgs(process.argv.slice(2));
  const env = readExplainEnv(process.env);
  const mongo = new MongoClient(env.mongoUrl);
  try {
    const attempts = mongo.db(env.mongoDb).collection('attempts');
    const total = await attempts.estimatedDocumentCount();
    const sample = await sampleLog(attempts, args.tenantId);

    const cases = [];
    for (const { name, query } of explainCases(sample)) {
      const { filter, sort, limit } = attemptLogQuery(query);
      const explained = await attempts
        .find(filter)
        .sort(sort)
        .limit(limit)
        .explain('executionStats');
      const planner: unknown = explained['queryPlanner'];
      cases.push({
        name,
        filter,
        summary: summarizePlan(explained),
        winningPlan:
          typeof planner === 'object' && planner !== null
            ? Reflect.get(planner, 'winningPlan')
            : undefined,
      });
    }

    const ok = cases.every((c) => c.summary.ok);
    process.stdout.write(
      `${JSON.stringify(
        {
          explainedAt: new Date().toISOString(),
          collection: { name: 'attempts', documents: total },
          sample,
          ok,
          cases,
        },
        null,
        2,
      )}\n`,
    );
    process.stderr.write(table(cases));
    process.stderr.write(
      `\n${ok ? 'Every' : 'Not every'} log query is served by an index scan without a sort stage (${total} attempts in the log).\n`,
    );
    if (!ok) process.exitCode = 1;
  } finally {
    await mongo.close();
  }
}

/**
 * The values to explain with, chosen so every filter walks real rows: the
 * tenant with the most attempts unless one is named, its endpoint with the
 * most attempts, that endpoint's event with the most attempts (one that was
 * retried), and a cursor `CURSOR_DEPTH` attempts down that endpoint's log.
 */
async function sampleLog(
  attempts: Collection<Document>,
  tenantId: string | undefined,
): Promise<LogSample> {
  const busiest = async (
    field: string,
    match: Document,
  ): Promise<string | undefined> => {
    const [top] = await attempts
      .aggregate<{ _id: unknown }>([
        { $match: match },
        { $group: { _id: `$${field}`, count: { $sum: 1 } } },
        { $sort: { count: -1, _id: 1 } },
        { $limit: 1 },
      ])
      .toArray();
    return typeof top?._id === 'string' ? top._id : undefined;
  };

  const tenant = tenantId ?? (await busiest('tenant_id', {}));
  if (tenant === undefined) {
    throw new Error(
      'the attempt log is empty: run the demo or a load test first',
    );
  }
  const endpoint = await busiest('endpoint_id', { tenant_id: tenant });
  const event =
    endpoint === undefined
      ? undefined
      : await busiest('event_id', { tenant_id: tenant, endpoint_id: endpoint });
  if (endpoint === undefined || event === undefined) {
    throw new Error(`tenant ${tenant} has no attempts`);
  }
  const deep = (
    await attempts
      .find({ tenant_id: tenant, endpoint_id: endpoint })
      .sort({ ts: -1, _id: -1 })
      .skip(CURSOR_DEPTH - 1)
      .limit(1)
      .toArray()
  )[0];
  const ts: unknown = deep?.['ts'];
  if (deep === undefined || !(ts instanceof Date)) {
    throw new Error(
      `endpoint ${endpoint} has fewer than ${CURSOR_DEPTH} attempts to page through`,
    );
  }
  return {
    tenantId: tenant,
    endpointId: endpoint,
    eventId: event,
    cursor: { ts, id: String(deep._id) },
  };
}

function table(
  cases: { name: string; summary: ReturnType<typeof summarizePlan> }[],
): string {
  const width = Math.max(...cases.map((c) => c.name.length));
  return cases
    .map(({ name, summary: s }) =>
      [
        name.padEnd(width),
        s.ok ? 'OK  ' : 'FAIL',
        s.stages.join(' < '),
        s.indexes.join(', '),
        `keys ${s.keysExamined ?? '?'} docs ${s.docsExamined ?? '?'} returned ${s.returned ?? '?'}`,
        s.problems.join('; '),
      ]
        .filter((part) => part !== '')
        .join('  '),
    )
    .join('\n')
    .concat('\n');
}

main().catch((error: unknown) => {
  process.stderr.write(`Explain failed: ${describeError(error)}\n`);
  process.exitCode = 1;
});
