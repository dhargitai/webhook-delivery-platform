import {
  HttpDemoApi,
  HttpReceiverControl,
  HttpWorkerKiller,
  idempotencyScene,
  receiverDownScene,
  type SceneDeps,
  type SceneResult,
  systemDemoClock,
  workerKillScene,
} from '@wdp/demo';
import type { DemoScene } from './demo-run-store.js';
import { type SceneRunContext, SceneRunner } from './scene-runner.js';

export interface SceneRunnerAddresses {
  /** This API, as the scenes call it: they observe through the public API. */
  apiUrl: string;
  /** The mock receiver as the worker calls it. */
  receiverUrl: string;
  /** The receiver's outage switch and statistics. */
  receiverControlUrl: string;
  /** The worker's kill route, and its token. */
  workerUrl: string;
  chaosToken: string;
}

const SCENES = {
  1: receiverDownScene,
  2: workerKillScene,
  3: idempotencyScene,
} as const;

/** The scenes of `@wdp/demo`, played against the live stack, as `ops demo` plays them. */
export class HttpSceneRunner extends SceneRunner {
  constructor(private readonly addresses: SceneRunnerAddresses) {
    super();
  }

  run(scene: DemoScene, context: SceneRunContext): Promise<SceneResult> {
    const deps: SceneDeps = {
      api: new HttpDemoApi(this.addresses.apiUrl, context.apiKey),
      receiver: new HttpReceiverControl(this.addresses.receiverControlUrl),
      killer: new HttpWorkerKiller(
        this.addresses.workerUrl,
        this.addresses.chaosToken,
      ),
      clock: systemDemoClock,
      narrate: context.narrate,
      receiverUrl: this.addresses.receiverUrl,
      runId: context.runId,
    };
    return SCENES[scene](deps);
  }
}
