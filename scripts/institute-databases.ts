import { parseArgs } from "node:util";
import { createDb } from "../src/lib/db";
import {
  listInstituteDatabases,
  urlForDatabase,
} from "../src/lib/db/institutes";
import { parseEnv } from "../src/lib/env";
import { loadLocalEnv } from "./lib/load-env";

/**
 * One database per institute (Phase 55, ADR-0086): lists the control database's registry.
 *
 *   npm run institute:databases                       # slug, database, status
 *   npm run institute:databases -- --backup-urls URL  # BACKUP_DATABASE_URLS for scripts/backup-db.sh: the control
 *                                                     # database and every active or suspended institute database,
 *                                                     # with the login of URL (the backup_reader; password via
 *                                                     # ~/.pgpass, never in the URL)
 */
async function main() {
  loadLocalEnv();
  const { values } = parseArgs({
    options: { "backup-urls": { type: "string" } },
  });
  const env = parseEnv();
  if (env.DATABASE_MODE !== "per_institute")
    throw new Error(
      "DATABASE_MODE is single: every institute is in DATABASE_URL.",
    );
  const { db, pool } = createDb(env.DATABASE_URL, { max: 1 });
  try {
    const rows = await listInstituteDatabases(db, [
      "active",
      "suspended",
      "erased",
    ]);
    const base = values["backup-urls"];
    if (base) {
      if (new URL(base).password)
        throw new Error(
          "Leave the password out of the URL: put it in ~/.pgpass.",
        );
      const urls = [
        base,
        ...rows
          .filter((r) => r.status !== "erased")
          .map((r) => urlForDatabase(base, r.databaseName)),
      ];
      console.log(urls.join(" "));
      return;
    }
    for (const r of rows)
      console.log(
        `${r.slug.padEnd(32)} ${r.databaseName.padEnd(40)} ${r.status}`,
      );
    if (!rows.length)
      console.log("No institute databases yet: npm run institute:create.");
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
