import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { getEnv } from "../env";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

export type DbHandle = { db: Database; pool: Pool };

/** Create a client. Callers that create their own handle must call `pool.end()`. */
export function createDb(
  connectionString: string,
  options: { max?: number } = {},
): DbHandle {
  const pool = new Pool({ connectionString, max: options.max ?? 5 });
  return { db: drizzle(pool, { schema }), pool };
}

const globalForDb = globalThis as unknown as { __instituteOsDb?: DbHandle };

/**
 * Shared client for the running app. Lazy, and cached on globalThis so Next.js
 * hot reload in development does not open a new pool on every change.
 * Keep the pool small: managed free-tier databases have low connection limits.
 */
export function getDb(): Database {
  globalForDb.__instituteOsDb ??= createDb(getEnv().DATABASE_URL);
  return globalForDb.__instituteOsDb.db;
}

export { schema };
