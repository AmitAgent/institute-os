import { parseArgs } from "node:util";
import { getStorage } from "../src/integrations/storage";
import { Client } from "pg";
import { eq } from "drizzle-orm";
import { createDb, schema } from "../src/lib/db";
import { instituteRoleName, urlForDatabase } from "../src/lib/db/institutes";
import { migrationDatabaseUrl, parseEnv, type ServerEnv } from "../src/lib/env";
import { setInstituteDatabaseStatus } from "./lib/institute-database";
import {
  DepartureError,
  eraseInstitute,
  exportInstitute,
  registerDeparture,
} from "../src/modules/tenancy/departure";
import { loadLocalEnv } from "./lib/load-env";

/**
 * When an institute leaves (Phase 56, ADR-0084, docs/operations/data-ownership.md). Provider only.
 *
 *   npm run institute:leave  -- --slug <slug> --requested-on 2027-03-31 [--grace-days 30] --note "<who asked, how>"
 *   npm run institute:export -- --slug <slug> --out /secure/exports
 *   npm run institute:erase  -- --slug <slug> --confirm <slug> --note "<confirmation sent to the owner>"
 *
 * `leave` suspends the institute and sets the first day of erasure. `export` writes every row and stored file with
 * a manifest (give it to the owner encrypted: `tar -C <out> -cf - <dir> | age -r <owner's key> > export.tar.age`).
 * `erase` needs DB_ADMIN_URL (a superuser), the grace period to be over and an export to exist.
 *
 * DATABASE_MODE=per_institute (Phase 55, ADR-0086): each command works in the institute's own database; `leave` also
 * stops routing to it, and `erase` then drops the database and its role and records the erasure in the control
 * database.
 */
async function instituteDatabaseOf(
  env: ServerEnv,
  slug: string,
): Promise<string | null> {
  if (env.DATABASE_MODE !== "per_institute") return null;
  const control = createDb(env.DATABASE_URL, { max: 1 });
  try {
    const [row] = await control.db
      .select({ name: schema.instituteDatabases.databaseName })
      .from(schema.instituteDatabases)
      .where(eq(schema.instituteDatabases.slug, slug));
    if (!row) throw new DepartureError(`No institute database for "${slug}".`);
    return row.name;
  } finally {
    await control.pool.end();
  }
}
const USAGE = `Usage:
  npm run institute:leave  -- --slug <slug> --requested-on <YYYY-MM-DD> [--grace-days 30] --note "<who asked, how>"
  npm run institute:export -- --slug <slug> --out <folder>
  npm run institute:erase  -- --slug <slug> --confirm <slug> --note "<confirmation sent to the owner>"`;

async function main() {
  loadLocalEnv();
  const { values, positionals } = parseArgs({
    options: {
      slug: { type: "string" },
      "requested-on": { type: "string" },
      "grace-days": { type: "string" },
      note: { type: "string" },
      out: { type: "string" },
      confirm: { type: "string" },
    },
    allowPositionals: true,
  });
  const command = positionals[0];
  if (!values.slug || !command) throw new Error(USAGE);
  const env = parseEnv();
  const storage = env.STORAGE_DRIVER === "mock" ? null : getStorage();
  const databaseName = await instituteDatabaseOf(env, values.slug);
  const inInstitute = (url: string) =>
    databaseName ? urlForDatabase(url, databaseName) : url;

  if (command === "erase") {
    if (values.confirm !== values.slug)
      throw new Error("Type the slug again with --confirm to erase.");
    const adminUrl = process.env.DB_ADMIN_URL;
    if (!adminUrl)
      throw new Error(
        "Set DB_ADMIN_URL (a superuser): erasure switches triggers off for its session.",
      );
    const { db, pool } = createDb(inInstitute(adminUrl), { max: 1 });
    let ended = false;
    try {
      const result = await eraseInstitute(db, storage, values.slug, {
        today: new Date().toISOString().slice(0, 10),
        note: values.note ?? "",
      });
      if (databaseName) {
        // The database is dropped next: close this connection to it first.
        await pool.end();
        ended = true;
        const control = createDb(env.DATABASE_URL, { max: 1 });
        try {
          await setInstituteDatabaseStatus(control.db, values.slug, "erased");
        } finally {
          await control.pool.end();
        }
        const admin = new Client({ connectionString: adminUrl });
        await admin.connect();
        try {
          await admin.query(
            `DROP DATABASE IF EXISTS ${admin.escapeIdentifier(databaseName)} WITH (FORCE)`,
          );
          await admin.query(
            `DROP ROLE IF EXISTS ${admin.escapeIdentifier(instituteRoleName(databaseName))}`,
          );
          await admin.query(
            `insert into erased_institutes (slug, former_tenant_id, erased_at, tables, rows, files, users_removed, note)
             select $1, gen_random_uuid(), now(), $2, $3, $4, $5, $6`,
            [
              values.slug,
              result.tables,
              result.rows,
              result.files,
              result.usersRemoved,
              `database ${databaseName} dropped`,
            ],
          );
        } finally {
          await admin.end();
        }
        console.log(`Database ${databaseName} and its role were dropped.`);
      }
      console.log(
        `Erased ${values.slug}: ${result.rows} rows in ${result.tables} tables, ${result.files} files, ${result.usersRemoved} logins. Backups holding it age out within 12 months (ADR-0061).`,
      );
    } finally {
      if (!ended) await pool.end();
    }
    return;
  }

  const { db, pool } = createDb(inInstitute(migrationDatabaseUrl(env)), {
    max: 1,
  });
  try {
    if (command === "leave") {
      const { eraseAfter } = await registerDeparture(db, values.slug, {
        requestedOn: values["requested-on"] ?? "",
        graceDays: Number(values["grace-days"] ?? 30),
        note: values.note ?? "",
      });
      if (databaseName) {
        const control = createDb(env.DATABASE_URL, { max: 1 });
        try {
          await setInstituteDatabaseStatus(
            control.db,
            values.slug,
            "suspended",
          );
        } finally {
          await control.pool.end();
        }
      }
      console.log(
        `${values.slug} is suspended. Next: institute:export. Erasure is allowed from ${eraseAfter}.`,
      );
    } else if (command === "export") {
      if (!values.out) throw new Error(USAGE);
      const { dir, manifest, manifestSha256 } = await exportInstitute(
        db,
        storage,
        values.slug,
        values.out,
      );
      const rows = Object.values(manifest.tables).reduce(
        (n, t) => n + t.rows,
        0,
      );
      console.log(
        `Exported ${rows} rows in ${Object.keys(manifest.tables).length} tables and ${manifest.files.count - manifest.files.missing} of ${manifest.files.count} files to ${dir}. Manifest SHA-256 ${manifestSha256}.`,
      );
      if (!storage)
        console.log("STORAGE_DRIVER is mock: file contents were not exported.");
    } else throw new Error(USAGE);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(
    error instanceof DepartureError || error instanceof Error
      ? error.message
      : "failed",
  );
  process.exit(1);
});
