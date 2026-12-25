import { eq } from "drizzle-orm";
import { createDb, schema, type DbHandle } from "../../src/lib/db";
import {
  instituteAppUrl,
  instituteConfigFromEnv,
  listInstituteDatabases,
} from "../../src/lib/db/institutes";
import type { ServerEnv } from "../../src/lib/env";

/**
 * Provider scripts and DATABASE_MODE (Phase 78, ADR-0090). In `single` mode every institute is in DATABASE_URL. In
 * `per_institute` mode DATABASE_URL is only the registry, so a script that works on an institute must open that
 * institute's own database, with its own role.
 */

/** Opens the database that holds one institute. The caller ends the pool. */
export async function openInstituteDb(
  env: ServerEnv,
  slug: string,
  options: { max?: number } = {},
): Promise<DbHandle> {
  const max = options.max ?? 1;
  if (env.DATABASE_MODE !== "per_institute")
    return createDb(env.DATABASE_URL, { max });
  const control = createDb(env.DATABASE_URL, { max: 1 });
  try {
    const t = schema.instituteDatabases;
    const [row] = await control.db.select().from(t).where(eq(t.slug, slug));
    if (!row || row.status === "erased")
      throw new Error(`No institute database for "${slug}".`);
    return createDb(
      instituteAppUrl(instituteConfigFromEnv(env), row.databaseName),
      { max },
    );
  } finally {
    await control.pool.end();
  }
}

/**
 * Runs `fn` on every database that holds institutes, one after the other: DATABASE_URL in `single` mode (label null),
 * each active institute database in `per_institute` mode (label: its slug).
 */
export async function forEachInstituteDb(
  env: ServerEnv,
  fn: (handle: DbHandle, label: string | null) => Promise<void>,
): Promise<void> {
  const run = async (url: string, label: string | null) => {
    const handle = createDb(url, { max: 1 });
    try {
      await fn(handle, label);
    } finally {
      await handle.pool.end();
    }
  };
  if (env.DATABASE_MODE !== "per_institute") return run(env.DATABASE_URL, null);
  const control = createDb(env.DATABASE_URL, { max: 1 });
  let rows;
  try {
    rows = await listInstituteDatabases(control.db);
  } finally {
    await control.pool.end();
  }
  const config = instituteConfigFromEnv(env);
  for (const row of rows)
    await run(instituteAppUrl(config, row.databaseName), row.slug);
}
