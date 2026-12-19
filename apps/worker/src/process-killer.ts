/**
 * Ends the worker's own process. An abstract class, so tests can record the
 * call instead of losing their process.
 */
export abstract class ProcessKiller {
  abstract killSelf(): void;
}

/**
 * `SIGKILL`, as a crash: no shutdown hook runs, nothing in flight is acked,
 * and Docker's restart policy starts the container again, since it did not
 * stop it itself.
 */
export class SigkillProcessKiller extends ProcessKiller {
  killSelf(): void {
    process.kill(process.pid, 'SIGKILL');
  }
}
