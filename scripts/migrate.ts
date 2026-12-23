import { createDb } from "../src/lib/db";
import {
  listInstituteDatabases,
  urlForDatabase,
} from "../src/lib/db/institutes";
import { migrationDatabaseUrl, parseEnv } from "../src/lib/env";
import { loadLocalEnv } from "./lib/load-env";
import { migrateDatabase } from "./lib/migrate-database";

/**
 * Apply pending migrations from ./drizzle. Safe to run repeatedly and in any environment:
 * it only applies migrations that have not been recorded yet and never drops anything.
 * Uses MIGRATION_DATABASE_URL (the `migrator` role, Phase 54) when set, else DATABASE_URL (local development).
 * It then syncs the code-defined permission catalogue and role templates (Phase 06), which only adds rows.
 *
 * DATABASE_MODE=per_institute (Phase 55, ADR-0086): the control database first, then every institute database in
 * turn (active and suspended), stopping at the first failure. One line per database.
 */
async function main() {
  loadLocalEnv();
  const env = parseEnv();
  // Phase 54 (ADR-0083): on servers the app's own role cannot change the schema, so migrations use the migrator.
  const url = migrationDatabaseUrl(env);
  const tenants = await migrateDatabase(url);
  if (env.DATABASE_MODE !== "per_institute") {
    console.log(
      `Migrations applied. Database is up to date. Access catalogue synced for ${tenants} institute(s).`,
    );
    return;
  }
  console.log("control database: up to date");
  const { db, pool } = createDb(url, { max: 1 });
  let institutes;
  try {
    institutes = await listInstituteDatabases(db, ["active", "suspended"]);
  } finally {
    await pool.end();
  }
  for (const [i, institute] of institutes.entries()) {
    try {
      await migrateDatabase(urlForDatabase(url, institute.databaseName));
      console.log(`${institute.slug} (${institute.databaseName}): up to date`);
    } catch (error) {
      console.error(
        `${institute.slug} (${institute.databaseName}): FAILED — ${error instanceof Error ? error.message : error}`,
      );
      console.error(
        `Stopped. ${institutes.length - i - 1} institute database(s) after it were not migrated; fix and run again.`,
      );
      process.exit(1);
    }
  }
  console.log(
    `Migrations applied to the control database and ${institutes.length} institute database(s).`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
