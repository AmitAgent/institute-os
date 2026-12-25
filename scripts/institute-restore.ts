import { spawn } from "node:child_process";
import { once } from "node:events";
import { parseArgs } from "node:util";
import { Client } from "pg";
import { eq } from "drizzle-orm";
import { createDb, schema } from "../src/lib/db";
import { instituteRoleName, urlForDatabase } from "../src/lib/db/institutes";
import { databaseUser, migrationDatabaseUrl, parseEnv } from "../src/lib/env";
import { roleNames, setUpRoles } from "./db-roles";
import { loadLocalEnv } from "./lib/load-env";

/**
 * Restores ONE institute from a backup; every other institute's database is left alone (Phase 78, ADR-0090).
 * DATABASE_MODE=per_institute only.
 *
 *   npm run institute:restore -- --slug <slug> --file io_x__2027-01-05T0230Z.dump            # restore beside it, look
 *   npm run institute:restore -- --slug <slug> --file … --swap --confirm <slug>              # and put it in its place
 *
 * `--file` is a decrypted dump made by scripts/backup-db.sh (`age --decrypt --identity <key> …`, on the owner's
 * machine). The dump goes into a NEW database and must hold this institute. With --swap the live database is renamed
 * to `<name>_old_<time>` and kept: the way back is to rename it again; drop it by hand once the restore is accepted.
 * Needs DB_ADMIN_URL (a superuser) and pg_restore of the server's major version.
 */
const stampOf = (now: Date) =>
  now.toISOString().slice(0, 16).replace(/[-T:]/g, "");

export async function restoreInstitute(input: {
  adminUrl: string;
  databaseName: string;
  slug: string;
  file: string;
  roles: { migrator: string; backup: string };
  swap: boolean;
  now?: Date;
}): Promise<{ restoredAs: string; previous: string | null; counts: string }> {
  const stamp = stampOf(input.now ?? new Date());
  const base = input.databaseName.slice(0, 45);
  const fresh = `${base}_new_${stamp}`;
  const previous = `${base}_old_${stamp}`;
  const admin = new Client({ connectionString: input.adminUrl });
  await admin.connect();
  const id = (s: string) => admin.escapeIdentifier(s);
  let keep = false;
  try {
    await admin.query(
      `CREATE DATABASE ${id(fresh)} OWNER ${id(input.roles.migrator)}`,
    );
    await admin.query(`REVOKE CONNECT ON DATABASE ${id(fresh)} FROM PUBLIC`);
    const freshUrl = urlForDatabase(input.adminUrl, fresh);
    // The connection goes in the environment, so no password shows in the process list.
    const target = new URL(freshUrl);
    const child = spawn(
      "pg_restore",
      [
        "--no-owner",
        "--no-privileges",
        "--exit-on-error",
        "--single-transaction",
        "--dbname",
        fresh,
        input.file,
      ],
      {
        env: {
          ...process.env,
          PGHOST: decodeURIComponent(
            target.searchParams.get("host") ?? target.hostname,
          ),
          PGPORT: target.port || "5432",
          PGUSER: decodeURIComponent(target.username),
          PGPASSWORD: decodeURIComponent(target.password),
          ...(target.searchParams.get("sslmode")
            ? { PGSSLMODE: target.searchParams.get("sslmode")! }
            : {}),
        },
        stdio: ["ignore", "ignore", "pipe"],
      },
    );
    let problem = "";
    child.stderr.on("data", (d: Buffer) => {
      problem = (problem + d.toString()).slice(-500);
    });
    const [code] = (await once(child, "close")) as [number | null];
    if (code !== 0) throw new Error(`pg_restore failed: ${problem.trim()}`);

    const check = new Client({ connectionString: freshUrl });
    await check.connect();
    let counts: string;
    try {
      const { rows } = await check.query<{ slug: string }>(
        "select slug from tenants",
      );
      if (rows.length !== 1 || rows[0]!.slug !== input.slug)
        throw new Error(
          `This backup does not hold only "${input.slug}". Nothing was changed.`,
        );
      const c = (
        await check.query<Record<string, string>>(
          "select (select count(*) from students) as students, (select count(*) from payments) as payments, (select max(created_at)::text from audit_logs) as newest",
        )
      ).rows[0]!;
      counts = `${c.students} students, ${c.payments} payments, newest audit entry ${c.newest ?? "none"}`;
    } finally {
      await check.end();
    }
    // Ownership and grants, as when the institute was created (ADR-0083, ADR-0086).
    await setUpRoles(
      freshUrl,
      {
        app: instituteRoleName(input.databaseName),
        migrator: input.roles.migrator,
        backup: input.roles.backup,
      },
      {},
    );
    keep = true;
    if (!input.swap) return { restoredAs: fresh, previous: null, counts };

    const end = (name: string) =>
      admin.query(
        "select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()",
        [name],
      );
    await admin.query(
      `ALTER DATABASE ${id(input.databaseName)} WITH ALLOW_CONNECTIONS false`,
    );
    try {
      await end(input.databaseName);
      await end(fresh);
      await admin.query(
        `ALTER DATABASE ${id(input.databaseName)} RENAME TO ${id(previous)}`,
      );
      try {
        await admin.query(
          `ALTER DATABASE ${id(fresh)} RENAME TO ${id(input.databaseName)}`,
        );
      } catch (error) {
        await admin.query(
          `ALTER DATABASE ${id(previous)} RENAME TO ${id(input.databaseName)}`,
        );
        throw error;
      }
    } catch (error) {
      await admin.query(
        `ALTER DATABASE ${id(input.databaseName)} WITH ALLOW_CONNECTIONS true`,
      );
      throw error;
    }
    // The old copy accepts connections again, for the administrator and the way back.
    await admin.query(
      `ALTER DATABASE ${id(previous)} WITH ALLOW_CONNECTIONS true`,
    );
    return { restoredAs: input.databaseName, previous, counts };
  } finally {
    if (!keep)
      await admin
        .query(`DROP DATABASE IF EXISTS ${id(fresh)} WITH (FORCE)`)
        .catch(() => undefined);
    await admin.end();
  }
}

async function main() {
  loadLocalEnv();
  const { values } = parseArgs({
    options: {
      slug: { type: "string" },
      file: { type: "string" },
      swap: { type: "boolean" },
      confirm: { type: "string" },
    },
  });
  if (!values.slug || !values.file)
    throw new Error(
      "Usage: npm run institute:restore -- --slug <slug> --file <decrypted dump> [--swap --confirm <slug>]",
    );
  if (values.swap && values.confirm !== values.slug)
    throw new Error("Type the slug again with --confirm to swap.");
  const env = parseEnv();
  if (env.DATABASE_MODE !== "per_institute")
    throw new Error(
      "DATABASE_MODE is single: a backup holds every institute, so one cannot be restored alone.",
    );
  const adminUrl = process.env.DB_ADMIN_URL;
  if (!adminUrl) throw new Error("Set DB_ADMIN_URL (a superuser).");
  const control = createDb(env.DATABASE_URL, { max: 1 });
  let databaseName: string;
  try {
    const t = schema.instituteDatabases;
    const [row] = await control.db
      .select()
      .from(t)
      .where(eq(t.slug, values.slug));
    if (!row || row.status === "erased")
      throw new Error(`No institute database for "${values.slug}".`);
    databaseName = row.databaseName;
  } finally {
    await control.pool.end();
  }
  const result = await restoreInstitute({
    adminUrl,
    databaseName,
    slug: values.slug,
    file: values.file,
    roles: {
      migrator: databaseUser(migrationDatabaseUrl(env)),
      backup: roleNames(process.env.DB_ROLE_PREFIX ?? "").backup,
    },
    swap: Boolean(values.swap),
  });
  console.log(`Restored: ${result.counts}.`);
  console.log(
    result.previous
      ? `${values.slug} now uses the restored data. The database it had before is kept as ${result.previous}. Next: npm run db:migrate (the backup may be older than the app).`
      : `It is in ${result.restoredAs}, beside the live one, which was not touched. Look at it, then drop it or run again with --swap --confirm ${values.slug}.`,
  );
}

if (process.argv[1]?.endsWith("institute-restore.ts"))
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
