import { Inject, Injectable } from '@nestjs/common';
import { DATABASE } from '@wdp/common';
import { type Database, generateApiKey } from '@wdp/core';
import { type Kysely, sql } from 'kysely';
import { DemoTenants } from './demo-tenants.js';

@Injectable()
export class KyselyDemoTenants extends DemoTenants {
  constructor(@Inject(DATABASE) private readonly db: Kysely<Database>) {
    super();
  }

  async isLiveGuest(tenantId: string): Promise<boolean> {
    const row = await this.db
      .selectFrom('tenants')
      .select('id')
      .where('id', '=', tenantId)
      .where('guest_expires_at', '>', sql<Date>`now()`)
      .executeTakeFirst();
    return row !== undefined;
  }

  async mintApiKey(tenantId: string): Promise<{ id: string; key: string }> {
    const { key, prefix, hash } = generateApiKey();
    const row = await this.db
      .insertInto('api_keys')
      .values({ tenant_id: tenantId, prefix, key_hash: hash })
      .returning('id')
      .executeTakeFirstOrThrow();
    return { id: row.id, key };
  }

  async deleteApiKey(id: string): Promise<void> {
    await this.db.deleteFrom('api_keys').where('id', '=', id).execute();
  }
}
