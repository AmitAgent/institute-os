import { parseArgs } from "node:util";
import { getStorage } from "../src/integrations/storage";
import { createDb } from "../src/lib/db";
import { parseEnv } from "../src/lib/env";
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
 */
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

  if (command === "erase") {
    if (values.confirm !== values.slug)
      throw new Error("Type the slug again with --confirm to erase.");
    const adminUrl = process.env.DB_ADMIN_URL;
    if (!adminUrl)
      throw new Error(
        "Set DB_ADMIN_URL (a superuser): erasure switches triggers off for its session.",
      );
    const { db, pool } = createDb(adminUrl, { max: 1 });
    try {
      const result = await eraseInstitute(db, storage, values.slug, {
        today: new Date().toISOString().slice(0, 10),
        note: values.note ?? "",
      });
      console.log(
        `Erased ${values.slug}: ${result.rows} rows in ${result.tables} tables, ${result.files} files, ${result.usersRemoved} logins. Backups holding it age out within 12 months (ADR-0061).`,
      );
    } finally {
      await pool.end();
    }
    return;
  }

  const { db, pool } = createDb(
    env.MIGRATION_DATABASE_URL ?? env.DATABASE_URL,
    { max: 1 },
  );
  try {
    if (command === "leave") {
      const { eraseAfter } = await registerDeparture(db, values.slug, {
        requestedOn: values["requested-on"] ?? "",
        graceDays: Number(values["grace-days"] ?? 30),
        note: values.note ?? "",
      });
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
