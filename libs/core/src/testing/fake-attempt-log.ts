import { randomBytes } from 'node:crypto';
import { type AttemptRecord, AttemptLog } from '../delivery/attempt-log.js';

/** An in-memory attempt log that keeps what it was given, for assertions. */
export class FakeAttemptLog extends AttemptLog {
  readonly records: AttemptRecord[] = [];
  /** The id each record was stored under, in the same order as `records`. */
  readonly ids: string[] = [];
  /** Set to make the next writes fail, like a database that is down. */
  failWith?: Error;

  async record(record: AttemptRecord): Promise<string> {
    if (this.failWith) throw this.failWith;
    // The shape of a MongoDB ObjectId in hex, like the real log's ids.
    const id = randomBytes(12).toString('hex');
    this.records.push(record);
    this.ids.push(id);
    return id;
  }
}
