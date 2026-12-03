import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "../src/lib/db";
import { parseEnv } from "../src/lib/env";
import { loadLocalEnv } from "./lib/load-env";

/**
 * Apply pending migrations from ./drizzle. Safe to run repeatedly and in any environment:
 * it only applies migrations that have not been recorded yet and never drops anything.
 */
async function main() {
  loadLocalEnv();
  const { DATABASE_URL } = parseEnv();
  const { db, pool } = createDb(DATABASE_URL, { max: 1 });
  try {
    await migrate(db, { migrationsFolder: "drizzle" });
    console.log("Migrations applied. Database is up to date.");
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
