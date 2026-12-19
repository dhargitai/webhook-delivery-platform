import type { Redis } from 'ioredis';
import { z } from 'zod';
import {
  type DemoRun,
  type DemoRunOutcome,
  DemoRunStore,
  type DemoScene,
  type NarrationLine,
} from './demo-run-store.js';

const runHash = z.object({
  tenantId: z.string(),
  scene: z
    .enum(['1', '2', '3'])
    .transform((value): DemoScene =>
      value === '1' ? 1 : value === '2' ? 2 : 3,
    ),
  state: z.enum(['running', 'passed', 'failed', 'error']),
  startedAt: z.string(),
  evidence: z.string().default('[]'),
  reasons: z.string().default('[]'),
});
const lines = z.array(z.string());
const narrationLine = z.object({ at: z.string(), line: z.string() });

/**
 * A run as a hash, its narration as a list beside it. Both expire after
 * `ttlSeconds`, a guest's lifetime, so nothing outlives the guest for long.
 */
export class RedisDemoRunStore extends DemoRunStore {
  constructor(
    private readonly redis: Redis,
    private readonly ttlSeconds: number,
    private readonly prefix = 'demo:',
  ) {
    super();
  }

  private runKey(id: string) {
    return `${this.prefix}run:{${id}}`;
  }

  private narrationKey(id: string) {
    return `${this.prefix}run:{${id}}:narration`;
  }

  async create(
    run: Pick<DemoRun, 'id' | 'tenantId' | 'scene' | 'startedAt'>,
  ): Promise<void> {
    const key = this.runKey(run.id);
    await this.redis
      .multi()
      .hset(key, {
        tenantId: run.tenantId,
        scene: String(run.scene),
        state: 'running',
        startedAt: run.startedAt,
      })
      .expire(key, this.ttlSeconds)
      .exec();
  }

  async narrate(runId: string, line: NarrationLine): Promise<void> {
    const key = this.narrationKey(runId);
    await this.redis
      .multi()
      .rpush(key, JSON.stringify(line))
      .expire(key, this.ttlSeconds)
      .exec();
  }

  async finish(runId: string, outcome: DemoRunOutcome): Promise<void> {
    await this.redis.hset(this.runKey(runId), {
      state: outcome.state,
      evidence: JSON.stringify(outcome.evidence),
      reasons: JSON.stringify(outcome.reasons),
    });
  }

  async get(runId: string): Promise<DemoRun | null> {
    const [hash, narration] = await Promise.all([
      this.redis.hgetall(this.runKey(runId)),
      this.redis.lrange(this.narrationKey(runId), 0, -1),
    ]);
    if (Object.keys(hash).length === 0) return null;
    const run = runHash.parse(hash);
    return {
      id: runId,
      tenantId: run.tenantId,
      scene: run.scene,
      state: run.state,
      startedAt: run.startedAt,
      narration: narration.map((raw) => narrationLine.parse(JSON.parse(raw))),
      evidence: lines.parse(JSON.parse(run.evidence)),
      reasons: lines.parse(JSON.parse(run.reasons)),
    };
  }
}
