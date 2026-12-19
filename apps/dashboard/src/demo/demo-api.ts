import { z } from 'zod';
import type { ApiClient } from '../api/api-client.js';

export type DemoScene = 1 | 2 | 3;

const runSchema = z
  .object({
    id: z.string(),
    scene: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    state: z.enum(['running', 'passed', 'failed', 'error']),
    started_at: z.string(),
    narration: z.array(z.object({ at: z.string(), line: z.string() })),
    evidence: z.array(z.string()),
    reasons: z.array(z.string()),
  })
  .transform((run) => ({
    id: run.id,
    scene: run.scene,
    state: run.state,
    startedAt: new Date(run.started_at),
    narration: run.narration.map((said) => ({
      at: new Date(said.at),
      line: said.line,
    })),
    evidence: run.evidence,
    reasons: run.reasons,
  }));

export type DemoRun = z.output<typeof runSchema>;

const startedSchema = z.object({ run_id: z.string() });

/** Starts a scene for the signed-in guest; resolves with the run's id. */
export async function startRun(
  client: ApiClient,
  scene: DemoScene,
): Promise<string> {
  return (await client.post('/demo/runs', startedSchema, { scene })).run_id;
}

export function getRun(client: ApiClient, id: string): Promise<DemoRun> {
  return client.get(`/demo/runs/${encodeURIComponent(id)}`, runSchema);
}
