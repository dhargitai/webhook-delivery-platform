import { describeError, parseDemoArgs, readDemoEnv } from './cli.js';
import {
  HttpDemoApi,
  HttpReceiverControl,
  idempotencyScene,
  receiverDownScene,
  type SceneDeps,
  type SceneRun,
  workerKillScene,
} from '@wdp/demo';
import { DockerWorkerKiller } from './demo/docker-worker-killer.js';
import { systemClock } from './load-test/pacer.js';

const SCENES = {
  1: receiverDownScene,
  2: workerKillScene,
  3: idempotencyScene,
} as const;

// Run on the host as `node dist/demo.js --api-key <key> [--scene 1|2|3|all]`
// against a Compose stack started with the demo scale (see the README's
// "Demo"): it kills worker containers, so it needs the host's Docker. The
// narration and each verdict go to stderr, the JSON report to stdout. Exits 1
// when a scene fails.
async function main(): Promise<void> {
  const args = parseDemoArgs(process.argv.slice(2));
  const env = readDemoEnv(process.env);
  const started = Date.now();
  const narrate = (line: string) => {
    const seconds = ((Date.now() - started) / 1000).toFixed(1).padStart(6);
    process.stderr.write(`[${seconds} s] ${line}\n`);
  };
  const deps: SceneDeps = {
    api: new HttpDemoApi(env.apiUrl, args.apiKey),
    receiver: new HttpReceiverControl(env.receiverControlUrl),
    killer: new DockerWorkerKiller(),
    clock: systemClock,
    narrate,
    receiverUrl: env.receiverUrl,
    runId: `demo-${started.toString(36)}`,
  };

  const runs: SceneRun[] = [];
  for (const scene of args.scenes) {
    process.stderr.write(`\n=== Scene ${scene} ===\n`);
    const run = await SCENES[scene](deps);
    runs.push(run);
    process.stderr.write(`${verdictText(run)}\n`);
  }

  const pass = runs.every((run) => run.pass);
  process.stdout.write(
    `${JSON.stringify({ runId: deps.runId, pass, scenes: runs }, null, 2)}\n`,
  );
  process.stderr.write(`\nDemo ${pass ? 'PASSED' : 'FAILED'}\n`);
  if (!pass) process.exitCode = 1;
}

function verdictText(run: SceneRun): string {
  return [
    `Scene ${run.scene}, ${run.title}: ${run.pass ? 'PASS' : 'FAIL'}`,
    ...run.evidence.map((line) => `  + ${line}`),
    ...run.reasons.map((line) => `  ! ${line}`),
  ].join('\n');
}

main().catch((error: unknown) => {
  process.stderr.write(`Demo failed: ${describeError(error)}\n`);
  process.exitCode = 1;
});
