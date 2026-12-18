import type { SceneResult } from '@wdp/demo';
import type { DemoScene } from './demo-run-store.js';

export interface SceneRunContext {
  /** Names the run's endpoints, event types and receiver keys. */
  runId: string;
  /** An API key of the guest's tenant, for the routes that need one. */
  apiKey: string;
  narrate: (line: string) => void;
}

/** Plays one scene against the live stack and judges it. */
export abstract class SceneRunner {
  abstract run(
    scene: DemoScene,
    context: SceneRunContext,
  ): Promise<SceneResult>;
}
