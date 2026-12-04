import type { AttemptRecord } from './attempt-log.js';
import type { AttemptCursor } from './cursor-codec.js';

/** One page of a tenant's delivery log, with optional narrowing filters. */
export interface AttemptQuery {
  /** Always from the auth context, never from client input. */
  tenantId: string;
  endpointId?: string;
  status?: AttemptRecord['status'];
  eventId?: string;
  /** The last attempt of the previous page; absent for the first page. */
  after?: AttemptCursor;
  /** Page size; the caller bounds it. */
  limit: number;
}

/** An attempt as read back from the log, with the id its cursor uses. */
export type StoredAttempt = AttemptRecord & { id: string };

export interface AttemptPage {
  /** Newest first, at most `limit`. */
  attempts: StoredAttempt[];
  /** Whether an older attempt matches beyond this page. No total is counted. */
  hasMore: boolean;
}

/** The read side of the attempt log: keyset pages, newest first. */
export abstract class AttemptHistory {
  abstract list(query: AttemptQuery): Promise<AttemptPage>;
}
