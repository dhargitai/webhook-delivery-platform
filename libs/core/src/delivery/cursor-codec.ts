import { InvalidCursorError } from '@wdp/domain';

/**
 * A position in the attempt log, which is read newest first by `ts` then
 * `_id`: the last attempt of a page, after which the next page starts.
 */
export interface AttemptCursor {
  ts: Date;
  /** The attempt document's ObjectId, as 24 lowercase hex characters. */
  id: string;
}

const BASE64URL = /^[A-Za-z0-9_-]+$/;
const OBJECT_ID_HEX = /^[0-9a-f]{24}$/;
/** The largest time a JavaScript `Date` (and so a BSON date read back) holds. */
const MAX_DATE_MS = 8.64e15;

/**
 * The opaque token for a position: base64url JSON of `{ts, _id}`, with `ts`
 * in epoch milliseconds, the precision of a BSON date, so the position comes
 * back exactly. It carries no tenant: the tenant always comes from auth.
 */
export function encodeAttemptCursor(cursor: AttemptCursor): string {
  return Buffer.from(
    JSON.stringify({ ts: cursor.ts.getTime(), _id: cursor.id }),
  ).toString('base64url');
}

/**
 * The position in a token, or `InvalidCursorError` for anything that is not
 * exactly what `encodeAttemptCursor` makes. Checked here, before a query is
 * built, so a bad token never becomes an invalid date or ObjectId in Mongo.
 */
export function decodeAttemptCursor(token: string): AttemptCursor {
  // Node's base64url decoder skips characters it does not know instead of
  // failing, so the alphabet is checked first.
  if (!BASE64URL.test(token)) throw new InvalidCursorError();

  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'));
  } catch (error) {
    throw new InvalidCursorError({ cause: error });
  }

  // An array or another value without exactly `ts` and `_id` fails below.
  if (typeof value !== 'object' || value === null) {
    throw new InvalidCursorError();
  }
  if (Object.keys(value).length !== 2) throw new InvalidCursorError();

  const { ts, _id } = value as { ts?: unknown; _id?: unknown };
  if (
    typeof ts !== 'number' ||
    !Number.isSafeInteger(ts) ||
    ts < 0 ||
    ts > MAX_DATE_MS
  ) {
    throw new InvalidCursorError();
  }
  if (typeof _id !== 'string' || !OBJECT_ID_HEX.test(_id)) {
    throw new InvalidCursorError();
  }
  return { ts: new Date(ts), id: _id };
}
