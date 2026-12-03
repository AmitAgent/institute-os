import { sql } from "drizzle-orm";
import { createDb } from "../src/lib/db";
import { assertSafeDatabaseOperation } from "../src/lib/db/safety";
import { appMeta } from "../src/lib/db/schema";
import { parseEnv } from "../src/lib/env";
import { loadLocalEnv } from "./lib/load-env";

/**
 * Synthetic development seed. Idempotent: running it twice leaves the same rows.
 * Phase 03 seeds bookkeeping markers only. Later phases add synthetic tenants, students etc.
 * here, using obviously fake data. NEVER put real student, parent, staff or payment data in a seed.
 */
export const SEED_ROWS = [
  { key: "seed.dataset", value: "synthetic-baseline-v1" },
  { key: "seed.data_classification", value: "synthetic-only" },
] as const;

async function main() {
  loadLocalEnv();
  const env = parseEnv();
  assertSafeDatabaseOperation({
    operation: "seed",
    appEnv: env.APP_ENV,
    nodeEnv: env.NODE_ENV,
    databaseUrl: env.DATABASE_URL,
    allowNonLocal: env.SEED_ALLOW_NON_LOCAL,
  });

  const { db, pool } = createDb(env.DATABASE_URL, { max: 1 });
  try {
    await db.transaction(async (tx) => {
      for (const row of SEED_ROWS) {
        await tx
          .insert(appMeta)
          .values(row)
          .onConflictDoUpdate({
            target: appMeta.key,
            set: { value: sql`excluded.value` },
            // Skip no-op updates so repeated seeding does not touch updated_at.
            setWhere: sql`${appMeta.value} is distinct from excluded.value`,
          });
      }
    });
    console.log(`Seeded ${SEED_ROWS.length} synthetic rows (idempotent).`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
