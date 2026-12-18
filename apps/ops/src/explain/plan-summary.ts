/** What one log query's `explain()` shows, judged against the PRD's rule. */
export interface PlanSummary {
  /** An index scan, with no sort stage and no collection scan. */
  ok: boolean;
  /** The winning plan's stages, from the root down, every branch in order. */
  stages: string[];
  /** The indexes the plan scans, in the same order. */
  indexes: string[];
  /** Why the plan breaks the rule; empty when it is ok. */
  problems: string[];
  /** Present when explained with `executionStats`. */
  returned?: number;
  keysExamined?: number;
  docsExamined?: number;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** Visits a plan node and its inputs, depth first, in the order they appear. */
function walk(node: unknown, visit: (node: Record<string, unknown>) => void) {
  if (!isObject(node)) return;
  visit(node);
  walk(node['inputStage'], visit);
  const inputs = node['inputStages'];
  if (Array.isArray(inputs)) for (const input of inputs) walk(input, visit);
}

const number = (value: unknown) =>
  typeof value === 'number' ? value : undefined;

/**
 * Judges an `explain()` output by the PRD's rule for the attempt log's
 * queries: each is served by an index scan whose order is the sort's, so
 * there is no sort stage (`SORT`, `SORT_MERGE`, ...) and no `COLLSCAN`.
 */
export function summarizePlan(explain: unknown): PlanSummary {
  const planner = isObject(explain) ? explain['queryPlanner'] : undefined;
  const winning = isObject(planner) ? planner['winningPlan'] : undefined;
  if (!isObject(winning)) {
    throw new Error('the explain output has no winning plan');
  }
  // The slot-based engine nests the plan's tree under `queryPlan`, next to its
  // own description of the slots; the classic engine's tree is the plan.
  const root = isObject(winning['queryPlan']) ? winning['queryPlan'] : winning;

  const stages: string[] = [];
  const indexes: string[] = [];
  walk(root, (node) => {
    const stage = node['stage'];
    if (typeof stage !== 'string') return;
    stages.push(stage);
    const index = node['indexName'];
    if (stage === 'IXSCAN' && typeof index === 'string') indexes.push(index);
  });

  const problems: string[] = [];
  for (const stage of stages) {
    if (stage.startsWith('SORT')) problems.push(`sorts in memory (${stage})`);
    if (stage === 'COLLSCAN') {
      problems.push('scans the whole collection (COLLSCAN)');
    }
  }
  if (!stages.includes('IXSCAN')) problems.push('uses no index');

  const summary: PlanSummary = {
    ok: problems.length === 0,
    stages,
    indexes,
    problems,
  };
  const stats = isObject(explain) ? explain['executionStats'] : undefined;
  if (isObject(stats)) {
    const returned = number(stats['nReturned']);
    const keysExamined = number(stats['totalKeysExamined']);
    const docsExamined = number(stats['totalDocsExamined']);
    if (returned !== undefined) summary.returned = returned;
    if (keysExamined !== undefined) summary.keysExamined = keysExamined;
    if (docsExamined !== undefined) summary.docsExamined = docsExamined;
  }
  return summary;
}
