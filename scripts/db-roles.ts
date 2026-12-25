import { Client } from "pg";
import { loadLocalEnv } from "./lib/load-env";

/**
 * Separate database roles (Phase 54, ADR-0083). Run by the database administrator, once per database and again
 * whenever it is safe to re-check (it only adds what is missing):
 *
 *   DB_ADMIN_URL=postgresql://postgres@localhost:5432/institute_os \
 *   APP_RW_PASSWORD=... MIGRATOR_PASSWORD=... BACKUP_READER_PASSWORD=... \
 *   npm run db:roles
 *
 * - `migrator` owns every table, sequence and function (it runs `npm run db:migrate`, deploys only).
 * - `app_rw` reads and writes rows: no DDL, no TRUNCATE, no change or delete of audit rows, no access to the
 *   migration journal. This is the only password the running app holds.
 * - `backup_reader` only reads (for `scripts/backup-db.sh`).
 *
 * Existing objects are handed to `migrator` (ALTER ... OWNER), and default privileges make every table a later
 * migration creates readable and writable by `app_rw` and readable by `backup_reader`. A password left out keeps the
 * role's current password; a role that does not exist yet needs one. Passwords are never printed.
 * `DB_ROLE_PREFIX` (default empty) prefixes the three names, for tests that must not touch real roles.
 */
const NAME = /^[a-z_][a-z0-9_]{0,40}$/;

export type RoleNames = { app: string; migrator: string; backup: string };

export function roleNames(prefix = ""): RoleNames {
  const names = {
    app: `${prefix}app_rw`,
    migrator: `${prefix}migrator`,
    backup: `${prefix}backup_reader`,
  };
  for (const n of Object.values(names))
    if (!NAME.test(n))
      throw new Error("DB_ROLE_PREFIX must be lowercase letters, digits or _");
  return names;
}

function password(name: string): string | undefined {
  const value = process.env[name];
  if (value === undefined || value === "") return undefined;
  if (value.length < 24)
    throw new Error(
      `${name} must be at least 24 characters (openssl rand -base64 32)`,
    );
  return value;
}

export async function setUpRoles(
  adminUrl: string,
  names: RoleNames,
  passwords: { app?: string; migrator?: string; backup?: string },
): Promise<string[]> {
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  const done: string[] = [];
  const id = (s: string) => client.escapeIdentifier(s);
  try {
    await client.query("BEGIN");
    const [{ db }] = (
      await client.query<{ db: string }>("select current_database() as db")
    ).rows as [{ db: string }];
    for (const key of ["migrator", "app", "backup"] as const) {
      const role = names[key];
      const exists = (
        await client.query("select 1 from pg_roles where rolname = $1", [role])
      ).rowCount;
      const pw = passwords[key];
      if (!exists) {
        if (!pw)
          throw new Error(
            `role ${role} does not exist: give its password to create it`,
          );
        await client.query(
          `CREATE ROLE ${id(role)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD ${client.escapeLiteral(pw)}`,
        );
        done.push(`created ${role}`);
      } else {
        await client.query(
          `ALTER ROLE ${id(role)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`,
        );
        if (pw) {
          await client.query(
            `ALTER ROLE ${id(role)} PASSWORD ${client.escapeLiteral(pw)}`,
          );
          done.push(`password set for ${role}`);
        }
      }
    }
    const { app, migrator, backup } = names;
    await client.query(
      `GRANT CONNECT ON DATABASE ${id(db)} TO ${id(app)}, ${id(migrator)}, ${id(backup)}`,
    );
    // Only the migrator creates things; it may create the drizzle schema on an empty database.
    await client.query(`GRANT CREATE ON DATABASE ${id(db)} TO ${id(migrator)}`);
    await client.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC`);
    await client.query(
      `GRANT USAGE, CREATE ON SCHEMA public TO ${id(migrator)}`,
    );
    await client.query(
      `GRANT USAGE ON SCHEMA public TO ${id(app)}, ${id(backup)}`,
    );

    // Hand every existing object in public and drizzle to the migrator, so later migrations can change them.
    const hasDrizzle = (
      await client.query("select 1 from pg_namespace where nspname = 'drizzle'")
    ).rowCount;
    if (hasDrizzle) {
      await client.query(`ALTER SCHEMA drizzle OWNER TO ${id(migrator)}`);
      await client.query(`GRANT USAGE ON SCHEMA drizzle TO ${id(backup)}`);
    }
    const objects = await client.query<{ kind: string; name: string }>(
      `select case c.relkind when 'S' then 'SEQUENCE' when 'v' then 'VIEW' when 'm' then 'MATERIALIZED VIEW' else 'TABLE' end as kind,
              format('%I.%I', n.nspname, c.relname) as name
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname in ('public', 'drizzle') and c.relkind in ('r', 'p', 'S', 'v', 'm')
         and pg_get_userbyid(c.relowner) <> $1
         and not (c.relkind = 'S' and exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype in ('a', 'i')))
       union all
       select 'FUNCTION', p.oid::regprocedure::text
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public', 'drizzle') and pg_get_userbyid(p.proowner) <> $1`,
      [migrator],
    );
    for (const o of objects.rows)
      await client.query(`ALTER ${o.kind} ${o.name} OWNER TO ${id(migrator)}`);
    if (objects.rowCount)
      done.push(`${objects.rowCount} object(s) now owned by ${migrator}`);

    // Rows only, for the app; read only, for backups. Existing objects, then everything the migrator creates later.
    await client.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${id(app)}`,
    );
    await client.query(
      `GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO ${id(app)}`,
    );
    await client.query(
      `GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${id(backup)}`,
    );
    await client.query(
      `GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO ${id(backup)}`,
    );
    if (hasDrizzle) {
      await client.query(
        `GRANT SELECT ON ALL TABLES IN SCHEMA drizzle TO ${id(backup)}`,
      );
      await client.query(
        `GRANT SELECT ON ALL SEQUENCES IN SCHEMA drizzle TO ${id(backup)}`,
      );
    }
    const dp = `ALTER DEFAULT PRIVILEGES FOR ROLE ${id(migrator)}`;
    await client.query(
      `${dp} IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${id(app)}`,
    );
    await client.query(
      `${dp} IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO ${id(app)}`,
    );
    await client.query(
      `${dp} IN SCHEMA public GRANT SELECT ON TABLES TO ${id(backup)}`,
    );
    await client.query(
      `${dp} IN SCHEMA public GRANT SELECT ON SEQUENCES TO ${id(backup)}`,
    );
    // The migration journal's schema does not exist yet on a new database: pg_dump needs it, its table and sequence.
    await client.query(`${dp} GRANT USAGE ON SCHEMAS TO ${id(backup)}`);
    await client.query(`${dp} GRANT SELECT ON TABLES TO ${id(backup)}`);
    await client.query(`${dp} GRANT SELECT ON SEQUENCES TO ${id(backup)}`);
    // The audit log is append-only for the app (its trigger also refuses UPDATE, DELETE and TRUNCATE).
    const audit = (
      await client.query(
        "select 1 from pg_tables where schemaname = 'public' and tablename = 'audit_logs'",
      )
    ).rowCount;
    if (audit)
      await client.query(
        `REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM ${id(app)}`,
      );
    await client.query("COMMIT");
    done.push(`grants checked on ${db}`);
    return done;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

async function main() {
  loadLocalEnv();
  const adminUrl = process.env.DB_ADMIN_URL;
  if (!adminUrl)
    throw new Error("set DB_ADMIN_URL (a superuser or the database owner)");
  const result = await setUpRoles(
    adminUrl,
    roleNames(process.env.DB_ROLE_PREFIX ?? ""),
    {
      app: password("APP_RW_PASSWORD"),
      migrator: password("MIGRATOR_PASSWORD"),
      backup: password("BACKUP_READER_PASSWORD"),
    },
  );
  for (const line of result) console.log(line);
  console.log(
    "Roles ready. Point DATABASE_URL at app_rw and MIGRATION_DATABASE_URL at migrator.",
  );
}

if (process.argv[1]?.endsWith("db-roles.ts"))
  main().catch((error: unknown) => {
    // pg errors carry no password; print the message only.
    console.error(error instanceof Error ? error.message : "failed");
    process.exit(1);
  });
