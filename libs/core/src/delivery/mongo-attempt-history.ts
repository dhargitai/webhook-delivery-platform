import {
  type Collection,
  type Document,
  type Filter,
  ObjectId,
  type WithId,
} from 'mongodb';
import { type AttemptDocument, fromDocument } from './attempt-document.js';
import {
  AttemptHistory,
  type AttemptPage,
  type AttemptQuery,
} from './attempt-history.js';

/** A log query as MongoDB runs it. */
export interface AttemptLogQuery {
  filter: Filter<Document>;
  /** The order every log index ends in, so the index serves it. */
  sort: { ts: -1; _id: -1 };
  limit: number;
}

/**
 * Builds the query for one page. The tenant is always the first condition,
 * so every query is served by an index that starts with it, and a cursor,
 * which carries no tenant, can only move within the caller's own log.
 *
 * The keyset condition for "older than the cursor" is written as `ts <=
 * cursor.ts` minus the rows at `cursor.ts` that are not older by `_id`,
 * instead of the textbook `$or` of the two cases: that keeps one index range
 * on `ts` (bounded at the cursor), where an `$or` may be planned as two scans
 * merged. The tie check then filters only the few rows fetched at exactly
 * `cursor.ts`.
 *
 * It asks for one row more than the page, which says whether there is more.
 */
export function attemptLogQuery(query: AttemptQuery): AttemptLogQuery {
  const filter: Filter<Document> = { tenant_id: query.tenantId };
  if (query.endpointId !== undefined) filter['endpoint_id'] = query.endpointId;
  if (query.status !== undefined) filter['status'] = query.status;
  if (query.eventId !== undefined) filter['event_id'] = query.eventId;
  if (query.after !== undefined) {
    const { ts, id } = query.after;
    filter['ts'] = { $lte: ts };
    filter['$nor'] = [{ ts, _id: { $gte: ObjectId.createFromHexString(id) } }];
  }
  return { filter, sort: { ts: -1, _id: -1 }, limit: query.limit + 1 };
}

/** Reads the attempt log the worker writes (see `MongoAttemptLog`). */
export class MongoAttemptHistory extends AttemptHistory {
  constructor(private readonly attempts: Collection<Document>) {
    super();
  }

  async list(query: AttemptQuery): Promise<AttemptPage> {
    const { filter, sort, limit } = attemptLogQuery(query);
    const rows = await this.attempts
      .find<WithId<AttemptDocument>>(filter)
      .sort(sort)
      .limit(limit)
      .toArray();
    return {
      attempts: rows.slice(0, query.limit).map(fromDocument),
      hasMore: rows.length > query.limit,
    };
  }
}
