import { sql } from "drizzle-orm";
import { createDb } from "../src/lib/db";
import { assertSafeDatabaseOperation } from "../src/lib/db/safety";
import { parseEnv } from "../src/lib/env";
import { loadLocalEnv } from "./lib/load-env";

/**
 * DESTRUCTIVE. Drops everything in the local development database.
 * `npm run db:reset` runs this, then migrations, then the seed, so the result is a clean rebuild.
 * Refuses production and any non-local database.
 */
async function main() {
  loadLocalEnv();
  const env = parseEnv();
  assertSafeDatabaseOperation({
    operation: "reset",
    appEnv: env.APP_ENV,
    nodeEnv: env.NODE_ENV,
    databaseUrl: env.DATABASE_URL,
  });

  const { db, pool } = createDb(env.DATABASE_URL, { max: 1 });
  try {
    await db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
    await db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
    await db.execute(sql`CREATE SCHEMA public`);
    console.log("Local database emptied.");
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
