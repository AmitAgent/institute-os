import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "../src/lib/db";
import { parseEnv } from "../src/lib/env";
import { syncAccessForAllTenants } from "../src/modules/identity-access/role-sync";
import { loadLocalEnv } from "./lib/load-env";

/**
 * Apply pending migrations from ./drizzle. Safe to run repeatedly and in any environment:
 * it only applies migrations that have not been recorded yet and never drops anything.
 * It then syncs the code-defined permission catalogue and role templates (Phase 06), which only adds rows.
 */
async function main() {
  loadLocalEnv();
  const { DATABASE_URL } = parseEnv();
  const { db, pool } = createDb(DATABASE_URL, { max: 1 });
  try {
    await migrate(db, { migrationsFolder: "drizzle" });
    // Permission keys and role templates live in code. Copy them into the database (add-only, repeatable).
    const access = await syncAccessForAllTenants(db);
    console.log(
      `Migrations applied. Database is up to date. Access catalogue synced for ${access.tenants} institute(s).`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
