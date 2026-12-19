import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { WorkerKiller } from '@wdp/demo';

const run = promisify(execFile);

/**
 * Kills the Compose stack's workers with `SIGKILL` and starts them again.
 * Every replica, since which one holds the call is not known. `docker kill`
 * counts as a manual stop, so the restart policy would leave them down: the
 * start is explicit, as in the fault run's script.
 */
export class DockerWorkerKiller implements WorkerKiller {
  async killAndRestart() {
    const { stdout } = await run('docker', ['compose', 'ps', '-q', 'worker']);
    const ids = stdout.split('\n').filter((id) => id !== '');
    if (ids.length === 0) throw new Error('no worker container is running');
    await run('docker', ['kill', '-s', 'KILL', ...ids]);
    await run('docker', ['start', ...ids]);
    return ids.length;
  }
}
