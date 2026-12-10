import type { Kysely } from 'kysely';
import type { Database } from '../db/schema.js';

/**
 * How many accepted rows wait for the relay: unpublished events and
 * unpublished replays, the two outboxes it drains. Each count reads only its
 * table's partial index on unpublished rows, so it stays cheap however much
 * published history the tables hold.
 */
export async function countUnpublished(db: Kysely<Database>): Promise<number> {
  const [events, replays] = await Promise.all([
    db
      .selectFrom('events')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('published_at', 'is', null)
      .executeTakeFirstOrThrow(),
    db
      .selectFrom('replays')
      .select((eb) => eb.fn.countAll<string>().as('count'))
      .where('published_at', 'is', null)
      .executeTakeFirstOrThrow(),
  ]);
  // Postgres returns count(*) as a bigint, which pg hands over as a string.
  return Number(events.count) + Number(replays.count);
}
