import { type Kysely, sql } from 'kysely';
import {
  type NewReplay,
  type ReplayCreation,
  ReplayStore,
} from '../replay-store.js';
import type { Database } from './schema.js';

export class KyselyReplayStore extends ReplayStore {
  constructor(private readonly db: Kysely<Database>) {
    super();
  }

  /**
   * One statement inserts the replay only if the event, and the endpoint when
   * one is named, belong to the tenant: the row is copied from the tenant's
   * event, so the tenant check cannot be skipped. Only when nothing was
   * inserted does a second read say which of the two was missing.
   */
  async create(replay: NewReplay): Promise<ReplayCreation> {
    const { replayId, tenantId, eventId, endpointId } = replay;
    const inserted = await this.db
      .insertInto('replays')
      .columns(['replay_id', 'tenant_id', 'event_id', 'endpoint_id'])
      .expression((eb) => {
        const fromEvent = eb
          .selectFrom('events')
          .select([
            // Parameters in a select list arrive untyped, so they are cast.
            sql<string>`${replayId}::uuid`.as('replay_id'),
            'tenant_id',
            'event_id',
            sql<string | null>`${endpointId ?? null}::uuid`.as('endpoint_id'),
          ])
          .where('tenant_id', '=', tenantId)
          .where('event_id', '=', eventId);
        return endpointId === undefined
          ? fromEvent
          : fromEvent.where((w) =>
              w.exists(
                w
                  .selectFrom('endpoints')
                  .select(sql.lit(1).as('found'))
                  .where('id', '=', endpointId)
                  .where('tenant_id', '=', tenantId),
              ),
            );
      })
      .returning('replay_id')
      .executeTakeFirst();
    if (inserted) return 'created';

    const event = await this.db
      .selectFrom('events')
      .select('event_id')
      .where('tenant_id', '=', tenantId)
      .where('event_id', '=', eventId)
      .executeTakeFirst();
    return event ? 'endpoint_not_found' : 'event_not_found';
  }
}
