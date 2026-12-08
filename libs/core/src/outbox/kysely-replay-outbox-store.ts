import { type Kysely, sql } from 'kysely';
import type { Database } from '../db/schema.js';
import { type OutboxBatch, OutboxStore } from './outbox-store.js';

/**
 * The outbox of replays: each waiting replay, handed out as its event with
 * the replay set, so the relay publishes it like an event. It keeps no
 * payload of its own and reads it from the event, which the retention purge
 * removes together with its replays.
 */
export class KyselyReplayOutboxStore extends OutboxStore {
  constructor(private readonly db: Kysely<Database>) {
    super();
  }

  processBatch<T>(
    limit: number,
    work: (batch: OutboxBatch) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction().execute(async (trx) => {
      // Only the replay rows are locked (FOR UPDATE OF): the event is read,
      // not changed, and must not hold back the events relay or the purge.
      // The order matches the partial index on unpublished replays.
      const rows = await trx
        .selectFrom('replays')
        .innerJoin('events', 'events.event_id', 'replays.event_id')
        .select([
          'replays.replay_id',
          'replays.endpoint_id',
          'events.event_id',
          'events.tenant_id',
          'events.event_type',
          'events.payload',
          'events.created_at',
        ])
        .where('replays.published_at', 'is', null)
        .orderBy('replays.created_at')
        .orderBy('replays.replay_id')
        .limit(limit)
        .forUpdate('replays')
        .skipLocked()
        .execute();

      return work({
        events: rows.map((row) => ({
          eventId: row.event_id,
          tenantId: row.tenant_id,
          eventType: row.event_type,
          payload: row.payload,
          createdAt: row.created_at,
          replay: {
            replayId: row.replay_id,
            ...(row.endpoint_id !== null && { endpointId: row.endpoint_id }),
          },
        })),
        markPublished: async (ids) => {
          if (ids.length === 0) {
            return;
          }
          await trx
            .updateTable('replays')
            .set({ published_at: sql<Date>`now()` })
            .where('replay_id', 'in', ids)
            .execute();
        },
      });
    });
  }
}
