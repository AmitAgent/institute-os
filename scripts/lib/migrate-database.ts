import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "../../src/lib/db";
import { syncAccessForAllTenants } from "../../src/modules/identity-access/role-sync";

/**
 * Applies pending migrations to one database and syncs the code-defined permission catalogue (add-only, repeatable).
 * Returns how many institutes the catalogue was synced for.
 */
export async function migrateDatabase(url: string): Promise<number> {
  const { db, pool } = createDb(url, { max: 1 });
  try {
    await migrate(db, { migrationsFolder: "drizzle" });
    return (await syncAccessForAllTenants(db)).tenants;
  } finally {
    await pool.end();
  }
}
