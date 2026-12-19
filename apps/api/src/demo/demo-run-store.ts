export type DemoScene = 1 | 2 | 3;
export type DemoRunState = 'running' | 'passed' | 'failed' | 'error';

export interface NarrationLine {
  /** ISO time the line was said. */
  at: string;
  line: string;
}

export interface DemoRun {
  id: string;
  tenantId: string;
  scene: DemoScene;
  state: DemoRunState;
  /** ISO. */
  startedAt: string;
  narration: NarrationLine[];
  /** What the judge saw, for a finished run. */
  evidence: string[];
  /** Why it failed, or the error that stopped it. */
  reasons: string[];
}

export interface DemoRunOutcome {
  state: Exclude<DemoRunState, 'running'>;
  evidence: readonly string[];
  reasons: readonly string[];
}

/** Scene runs, as a guest's dashboard follows them. Kept as long as a guest lives. */
export abstract class DemoRunStore {
  abstract create(
    run: Pick<DemoRun, 'id' | 'tenantId' | 'scene' | 'startedAt'>,
  ): Promise<void>;
  abstract narrate(runId: string, line: NarrationLine): Promise<void>;
  abstract finish(runId: string, outcome: DemoRunOutcome): Promise<void>;
  abstract get(runId: string): Promise<DemoRun | null>;
}
