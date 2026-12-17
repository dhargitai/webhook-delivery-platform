import type { WorkerStop } from './fault-report.js';

/** The line the host script writes once it has made its last stop. */
const DONE = 'done';
const SIGNALS: readonly string[] = ['SIGKILL', 'SIGTERM'];

export interface StopLog {
  stops: WorkerStop[];
  /** Whether the script has made its last stop, so the log is complete. */
  done: boolean;
}

function isSignal(value: string): value is WorkerStop['signal'] {
  return SIGNALS.includes(value);
}

/**
 * Reads the stop log the host script appends to: one `<ISO time> <signal>`
 * line per worker it stopped, then `done`. A bad line throws, naming it: a
 * stop the report misses would turn an explained repeat into a failed run.
 */
export function parseStops(text: string): StopLog {
  const stops: WorkerStop[] = [];
  let done = false;
  const lines = text.split('\n');
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    if (line === '') continue;
    const where = `stop log line ${index + 1} ("${line}")`;
    if (done) throw new Error(`${where} comes after "${DONE}"`);
    if (line === DONE) {
      done = true;
      continue;
    }
    const [time, signal, ...rest] = line.split(/\s+/);
    const at = new Date(time ?? '');
    if (Number.isNaN(at.getTime())) {
      throw new Error(`${where} does not start with an ISO time`);
    }
    if (signal === undefined || !isSignal(signal) || rest.length > 0) {
      throw new Error(`${where} does not end with SIGKILL or SIGTERM`);
    }
    stops.push({ at, signal });
  }
  return { stops, done };
}
