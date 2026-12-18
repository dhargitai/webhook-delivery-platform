import { Inject, Injectable } from '@nestjs/common';
import { DATABASE } from '@wdp/common';
import type { Database } from '@wdp/core';
import { type Kysely, sql } from 'kysely';
import {
  type GuestCreation,
  GuestsRepository,
  type NewGuest,
} from './guests.repository.js';

/**
 * Serialises guest creation, so the count of live guests and the insert act
 * as one: two sign-ins at once cannot both take the last place. The value is
 * arbitrary; it only has to be this lock's own.
 */
const GUEST_CREATION_LOCK = 52_000_001;

@Injectable()
export class KyselyGuestsRepository extends GuestsRepository {
  constructor(@Inject(DATABASE) private readonly db: Kysely<Database>) {
    super();
  }

  create(guest: NewGuest): Promise<GuestCreation> {
    return this.db.transaction().execute(async (trx) => {
      // Held until the transaction ends.
      await sql`SELECT pg_advisory_xact_lock(${GUEST_CREATION_LOCK})`.execute(
        trx,
      );
      // Expiry is judged by the database clock, the one that stamps it.
      const live = await trx
        .selectFrom('tenants')
        .select([
          sql<string>`count(*)`.as('count'),
          sql<
            string | null
          >`extract(epoch from min(guest_expires_at) - now())`.as('oldestLeft'),
        ])
        .where('guest_expires_at', '>', sql<Date>`now()`)
        .executeTakeFirstOrThrow();
      if (Number(live.count) >= guest.maxGuests) {
        return {
          created: false,
          retryAfterSeconds: Math.max(1, Math.ceil(Number(live.oldestLeft))),
        };
      }

      const tenant = await trx
        .insertInto('tenants')
        .values({
          name: guest.name,
          guest_expires_at: sql<Date>`now() + make_interval(secs => ${guest.ttlSeconds})`,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const user = await trx
        .insertInto('users')
        .values({
          tenant_id: tenant.id,
          email: guest.email,
          password_hash: guest.passwordHash,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      return { created: true, tenantId: tenant.id, userId: user.id };
    });
  }

  async findExpired(limit: number): Promise<string[]> {
    const rows = await this.db
      .selectFrom('tenants')
      .select('id')
      .where('guest_expires_at', '<=', sql<Date>`now()`)
      .orderBy('guest_expires_at')
      .limit(limit)
      .execute();
    return rows.map((row) => row.id);
  }

  async deleteTenant(tenantId: string): Promise<void> {
    // Only a guest: a seeded tenant is never deleted here, whatever id comes.
    await this.db
      .deleteFrom('tenants')
      .where('id', '=', tenantId)
      .where('guest_expires_at', 'is not', null)
      .execute();
  }
}
