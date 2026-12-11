import { createDatabase } from '@wdp/core';
import { parseSeedArgs, readDatabaseUrl } from './cli.js';
import { seedTenant } from './seed-tenant.js';

// Run as `node dist/seed.js [--tenant <name>] [--email <address>]`.
async function main(): Promise<void> {
  const databaseUrl = readDatabaseUrl(process.env);
  const options = parseSeedArgs(process.argv.slice(2));

  const db = createDatabase(databaseUrl);
  try {
    const { tenantId, created, apiKey, email, password } = await seedTenant(
      db,
      options,
    );
    process.stdout.write(
      [
        `Tenant "${options.tenantName}" (${tenantId}) ${created ? 'created' : 'already existed'}.`,
        '',
        'API key, shown once. Store it now, only its hash is kept:',
        apiKey,
        '',
        'Dashboard login, shown once (a new password on every run; the previous one no longer works):',
        `  email:    ${email}`,
        `  password: ${password}`,
        '',
      ].join('\n'),
    );
  } finally {
    await db.destroy();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `Seed failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
