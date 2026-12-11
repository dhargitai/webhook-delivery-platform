import {
  type Database,
  generateApiKey,
  generatePassword,
  hashPassword,
} from '@wdp/core';
import type { Kysely } from 'kysely';

export interface SeedResult {
  tenantId: string;
  /** False when a tenant of that name already existed and was reused. */
  created: boolean;
  /** The full key. Shown once: only its hash is stored. */
  apiKey: string;
  /** The dashboard user's login, in lower case. */
  email: string;
  /** The dashboard user's new password. Shown once: only its hash is stored. */
  password: string;
}

export interface SeedOptions {
  tenantName: string;
  /** The dashboard user's login; `defaultUserEmail(tenantName)` when absent. */
  email?: string;
}

/**
 * `admin@<tenant>.local`, the tenant's name lower-cased with every run of
 * other characters than `a-z`, `0-9` and `-` made one `-`.
 */
export function defaultUserEmail(tenantName: string): string {
  const slug = tenantName
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `admin@${slug === '' ? 'tenant' : slug}.local`;
}

/**
 * Creates a tenant (or finds the one of that name), issues it a new API key,
 * and gives its dashboard user a new password, creating the user if needed.
 * Earlier keys stay valid, so running it again never locks an integration
 * out; the user's previous password stops working.
 *
 * Tenant names are not unique in the schema, so two runs at the same moment
 * could both create one: this is a manual operator script, not a service.
 */
export async function seedTenant(
  db: Kysely<Database>,
  { tenantName, email = defaultUserEmail(tenantName) }: SeedOptions,
): Promise<SeedResult> {
  const login = email.toLowerCase();
  const password = generatePassword();
  // Hashed before the transaction opens: scrypt takes tens of milliseconds.
  const passwordHash = await hashPassword(password);

  // One transaction, so a run refused for its email keeps no tenant or key.
  return db.transaction().execute(async (trx) => {
    const existing = await trx
      .selectFrom('tenants')
      .select('id')
      .where('name', '=', tenantName)
      .orderBy('created_at')
      .limit(1)
      .executeTakeFirst();

    const tenantId =
      existing?.id ??
      (
        await trx
          .insertInto('tenants')
          .values({ name: tenantName })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;

    const { key, prefix, hash } = generateApiKey();
    await trx
      .insertInto('api_keys')
      .values({ tenant_id: tenantId, prefix, key_hash: hash })
      .execute();

    // The update applies only to the tenant's own user, so the unique index
    // decides ownership in the same statement: no check-then-write gap in
    // which another tenant's user could be overwritten.
    const user = await trx
      .insertInto('users')
      .values({
        tenant_id: tenantId,
        email: login,
        password_hash: passwordHash,
      })
      .onConflict((oc) =>
        oc
          .column('email')
          .doUpdateSet({
            password_hash: (eb) => eb.ref('excluded.password_hash'),
          })
          .where((eb) =>
            eb('users.tenant_id', '=', eb.ref('excluded.tenant_id')),
          ),
      )
      .returning('id')
      .executeTakeFirst();
    if (user === undefined) {
      throw new Error(`the email ${login} belongs to another tenant's user`);
    }

    return {
      tenantId,
      created: existing === undefined,
      apiKey: key,
      email: login,
      password,
    };
  });
}
