import { describe, expect, it } from 'vitest';
import { summarizePlan } from './plan-summary.js';

const ixscan = (indexName: string) => ({
  stage: 'IXSCAN',
  indexName,
  keyPattern: { tenant_id: 1, ts: -1, _id: -1 },
});

const explainOf = (winningPlan: object, stats = { n: 50, k: 50, d: 50 }) => ({
  queryPlanner: { winningPlan },
  executionStats: {
    nReturned: stats.n,
    totalKeysExamined: stats.k,
    totalDocsExamined: stats.d,
  },
});

describe('summarizePlan', () => {
  it('passes an index scan under a fetch and a limit, naming its index and its counts', () => {
    const summary = summarizePlan(
      explainOf({
        stage: 'LIMIT',
        inputStage: { stage: 'FETCH', inputStage: ixscan('tenant_ts_idx') },
      }),
    );

    expect(summary).toEqual({
      ok: true,
      stages: ['LIMIT', 'FETCH', 'IXSCAN'],
      indexes: ['tenant_ts_idx'],
      problems: [],
      returned: 50,
      keysExamined: 50,
      docsExamined: 50,
    });
  });

  it('fails a plan that sorts in memory', () => {
    const summary = summarizePlan(
      explainOf({
        stage: 'SORT',
        inputStage: {
          stage: 'FETCH',
          inputStage: ixscan('tenant_status_ts_idx'),
        },
      }),
    );

    expect(summary.ok).toBe(false);
    expect(summary.problems).toEqual(['sorts in memory (SORT)']);
  });

  it('fails a plan that scans the collection', () => {
    const summary = summarizePlan(
      explainOf({ stage: 'LIMIT', inputStage: { stage: 'COLLSCAN' } }),
    );

    expect(summary.ok).toBe(false);
    expect(summary.problems).toEqual([
      'scans the whole collection (COLLSCAN)',
      'uses no index',
    ]);
  });

  it('fails a plan that uses no index, even without a sort or a scan', () => {
    const summary = summarizePlan(explainOf({ stage: 'EOF' }));

    expect(summary.ok).toBe(false);
    expect(summary.problems).toEqual(['uses no index']);
  });

  it('reads every branch of a plan with several inputs', () => {
    const summary = summarizePlan(
      explainOf({
        stage: 'FETCH',
        inputStage: {
          stage: 'OR',
          inputStages: [
            ixscan('a_idx'),
            { stage: 'SORT_MERGE', inputStage: ixscan('b_idx') },
          ],
        },
      }),
    );

    expect(summary.stages).toEqual([
      'FETCH',
      'OR',
      'IXSCAN',
      'SORT_MERGE',
      'IXSCAN',
    ]);
    expect(summary.indexes).toEqual(['a_idx', 'b_idx']);
    expect(summary.problems).toEqual(['sorts in memory (SORT_MERGE)']);
  });

  it('reads a plan the slot-based engine nests under queryPlan', () => {
    const summary = summarizePlan(
      explainOf({
        queryPlan: {
          stage: 'LIMIT',
          inputStage: {
            stage: 'FETCH',
            inputStage: ixscan('tenant_event_ts_idx'),
          },
        },
        slotBasedPlan: { stages: '[1] limit ...' },
      }),
    );

    expect(summary.ok).toBe(true);
    expect(summary.indexes).toEqual(['tenant_event_ts_idx']);
  });

  it('refuses output with no winning plan', () => {
    expect(() => summarizePlan({ ok: 1 })).toThrow(/winning plan/);
  });
});
