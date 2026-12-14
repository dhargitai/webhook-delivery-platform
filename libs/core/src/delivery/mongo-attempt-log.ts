import { type Collection, type Document, ObjectId } from 'mongodb';
import { LOG_INDEXES, toDocument } from './attempt-document.js';
import { AttemptLog, type AttemptRecord } from './attempt-log.js';

/** PRD: the attempt log keeps 30 days, the same as the `events` rows replay reads. */
export const ATTEMPT_RETENTION_SECONDS = 30 * 24 * 60 * 60;

/** The attempt log in a MongoDB collection (append-only, expiring after 30 days). */
export class MongoAttemptLog extends AttemptLog {
  constructor(private readonly attempts: Collection<Document>) {
    super();
  }

  /**
   * Creates the log's indexes and its TTL. Idempotent, so the worker can call
   * it on every boot; MongoDB refuses a same-named index with other options,
   * which turns drift into a loud failure instead of a silent second index.
   */
  async ensureIndexes(): Promise<void> {
    for (const { name, key } of LOG_INDEXES) {
      await this.attempts.createIndex({ ...key }, { name });
    }
    // A TTL index must be on one field; the compound indexes above can't expire.
    await this.attempts.createIndex(
      { ts: 1 },
      { name: 'ts_ttl_idx', expireAfterSeconds: ATTEMPT_RETENTION_SECONDS },
    );
  }

  async record(record: AttemptRecord): Promise<string> {
    // The id is chosen here rather than read back from `insertedId`, which
    // the driver cannot type for a schemaless collection.
    const id = new ObjectId();
    await this.attempts.insertOne({ _id: id, ...toDocument(record) });
    return id.toHexString();
  }
}
