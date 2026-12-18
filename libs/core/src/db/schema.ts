import type { ColumnType, Generated } from 'kysely';

/** Postgres timestamptz: read as a Date, written as a Date or ISO string. */
type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;

/** A nullable bytea part of a sealed secret, read and written as a Buffer. */
type SealedColumn = ColumnType<
  Buffer | null,
  Buffer | null | undefined,
  Buffer | null
>;

export interface TenantsTable {
  id: Generated<string>;
  name: string;
  created_at: Generated<Date>;
  /** Set on a public demo guest only: when it expires and is deleted. */
  guest_expires_at: ColumnType<Date | null, Date | string | null | undefined>;
}

export interface ApiKeysTable {
  id: Generated<string>;
  tenant_id: string;
  prefix: string;
  key_hash: string;
  created_at: Generated<Date>;
  revoked_at: ColumnType<
    Date | null,
    Date | string | null | undefined,
    Date | string | null
  >;
}

export interface EndpointsTable {
  id: Generated<string>;
  tenant_id: string;
  url: string;
  /**
   * `whsec_...` in plaintext: only on rows that predate the sealed columns and
   * that the ops backfill has not sealed yet. Exactly one of this and the
   * sealed secret is set (a check constraint).
   */
  signing_secret: ColumnType<
    string | null,
    string | null | undefined,
    string | null
  >;
  /** The sealed signing secret (`SealedSecret`): all five set, or none. */
  secret_kek_id: ColumnType<
    string | null,
    string | null | undefined,
    string | null
  >;
  secret_wrapped_dek: SealedColumn;
  secret_iv: SealedColumn;
  secret_ciphertext: SealedColumn;
  secret_tag: SealedColumn;
  /**
   * The secret signed with before the last rotation (`SealedSecret`, same
   * AAD), kept until `previous_secret_expires_at`: all six set, or none.
   */
  previous_secret_kek_id: ColumnType<
    string | null,
    string | null | undefined,
    string | null
  >;
  previous_secret_wrapped_dek: SealedColumn;
  previous_secret_iv: SealedColumn;
  previous_secret_ciphertext: SealedColumn;
  previous_secret_tag: SealedColumn;
  /** The end of the rotation overlap; past it, only the current secret signs. */
  previous_secret_expires_at: ColumnType<
    Date | null,
    Date | string | null | undefined,
    Date | string | null
  >;
  description: ColumnType<
    string | null,
    string | null | undefined,
    string | null
  >;
  status: ColumnType<
    'active' | 'disabled',
    'active' | 'disabled' | undefined,
    'active' | 'disabled'
  >;
  /** Calls per second over the limiter's default; null keeps the default. */
  rate_per_second: ColumnType<
    number | null,
    number | null | undefined,
    number | null
  >;
  /** Bucket capacity over the limiter's default; null keeps the default. */
  burst: ColumnType<number | null, number | null | undefined, number | null>;
  created_at: Generated<Date>;
}

export interface SubscriptionsTable {
  id: Generated<string>;
  tenant_id: string;
  endpoint_id: string;
  event_type: string;
  created_at: Generated<Date>;
}

export interface EventsTable {
  event_id: string;
  tenant_id: string;
  idempotency_key: string | null;
  request_hash: string;
  event_type: string;
  // Any JSON value comes back. It is written as a JSON string because the pg
  // driver would turn a JS array into a Postgres array literal instead.
  payload: ColumnType<unknown, string, string>;
  created_at: Timestamp;
  published_at: ColumnType<
    Date | null,
    Date | string | null,
    Date | string | null
  >;
}

export interface UsersTable {
  id: Generated<string>;
  tenant_id: string;
  /** Lower case (a check constraint), unique across tenants. */
  email: string;
  /** `scrypt$N$r$p$<salt>$<hash>`, from `hashPassword`. */
  password_hash: string;
  created_at: Generated<Date>;
}

export interface ReplaysTable {
  replay_id: string;
  tenant_id: string;
  event_id: string;
  /** null: the replay goes to the event's current subscribers. */
  endpoint_id: string | null;
  created_at: Timestamp;
  published_at: ColumnType<
    Date | null,
    Date | string | null | undefined,
    Date | string | null
  >;
}

/** Only the tables the code reads or writes so far; more arrive with their features. */
export interface Database {
  tenants: TenantsTable;
  api_keys: ApiKeysTable;
  endpoints: EndpointsTable;
  subscriptions: SubscriptionsTable;
  events: EventsTable;
  replays: ReplaysTable;
  users: UsersTable;
}
