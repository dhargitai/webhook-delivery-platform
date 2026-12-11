import { Inject, Injectable } from '@nestjs/common';
import { DATABASE } from '@wdp/common';
import type { Database } from '@wdp/core';
import type { Kysely } from 'kysely';
import { type UserRecord, UsersRepository } from './users.repository.js';

@Injectable()
export class KyselyUsersRepository extends UsersRepository {
  constructor(@Inject(DATABASE) private readonly db: Kysely<Database>) {
    super();
  }

  async findByEmail(email: string): Promise<UserRecord | null> {
    const row = await this.db
      .selectFrom('users')
      .select(['id', 'tenant_id', 'password_hash'])
      .where('email', '=', email)
      .executeTakeFirst();
    return row
      ? {
          userId: row.id,
          tenantId: row.tenant_id,
          passwordHash: row.password_hash,
        }
      : null;
  }
}
