import { Client } from "pg";
import { sql } from "drizzle-orm";
import { schema, type Database } from "../../src/lib/db";
import {
  instituteDatabaseName,
  institutePassword,
  instituteRoleName,
  urlForDatabase,
} from "../../src/lib/db/institutes";
import { setUpRoles } from "../db-roles";
import { migrateDatabase } from "./migrate-database";

/**
 * Creates (or finishes) one institute's own database (Phase 55, ADR-0086):
 *
 * 1. its role `io_<slug>_app`, password derived from INSTITUTE_DB_PASSWORD_KEY (never stored or printed);
 * 2. its database `io_<slug>`, owned by the migrator; nobody but its own role, the migrator and the backup reader may
 *    connect (CONNECT is revoked from PUBLIC, here and on the control database);
 * 3. the same grants as app_rw has in a shared database (ADR-0083), then the migrations, as the migrator;
 * 4. its row in the control database's registry, last, so a half-made database is never routed to.
 *
 * Re-running finishes a half-made one. `adminUrl` is a superuser of the server.
 */
export async function createInstituteDatabase(input: {
  adminUrl: string;
  migrationUrl: string;
  control: Database;
  passwordKey: string;
  roles: { migrator: string; backup: string };
  slug: string;
  domain: string | null;
  /** Tests: copy an already-migrated database instead of starting empty. */
  template?: string;
}): Promise<{ databaseName: string; role: string }> {
  const databaseName = instituteDatabaseName(input.slug);
  const role = instituteRoleName(databaseName);
  const password = institutePassword(input.passwordKey, role);
  const admin = new Client({ connectionString: input.adminUrl });
  await admin.connect();
  const id = (s: string) => admin.escapeIdentifier(s);
  try {
    const exists = (
      await admin.query("select 1 from pg_roles where rolname = $1", [role])
    ).rowCount;
    await admin.query(
      `${exists ? "ALTER" : "CREATE"} ROLE ${id(role)} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD ${admin.escapeLiteral(password)}`,
    );
    const dbExists = (
      await admin.query("select 1 from pg_database where datname = $1", [
        databaseName,
      ])
    ).rowCount;
    if (!dbExists)
      await admin.query(
        `CREATE DATABASE ${id(databaseName)} OWNER ${id(input.roles.migrator)}${input.template ? ` TEMPLATE ${id(input.template)}` : ""}`,
      );
    await admin.query(
      `REVOKE CONNECT ON DATABASE ${id(databaseName)} FROM PUBLIC`,
    );
    const [{ control }] = (
      await admin.query<{ control: string }>(
        "select current_database() as control",
      )
    ).rows as [{ control: string }];
    await admin.query(`REVOKE CONNECT ON DATABASE ${id(control)} FROM PUBLIC`);
  } finally {
    await admin.end();
  }
  const setRoles = () =>
    setUpRoles(
      urlForDatabase(input.adminUrl, databaseName),
      { app: role, migrator: input.roles.migrator, backup: input.roles.backup },
      {},
    );
  await setRoles();
  await migrateDatabase(urlForDatabase(input.migrationUrl, databaseName));
  // Again, now that audit_logs exists: the app's role may add to it but not change it.
  await setRoles();
  const t = schema.instituteDatabases;
  await input.control
    .insert(t)
    .values({
      slug: input.slug,
      primaryDomain: input.domain,
      databaseName,
      status: "active",
    })
    .onConflictDoUpdate({
      target: t.slug,
      set: {
        primaryDomain: input.domain,
        status: "active",
        updatedAt: sql`now()`,
      },
    });
  return { databaseName, role };
}

/** Suspends or reactivates routing to an institute's database (its data stays). */
export async function setInstituteDatabaseStatus(
  control: Database,
  slug: string,
  status: "active" | "suspended" | "erased",
) {
  const t = schema.instituteDatabases;
  const rows = await control
    .update(t)
    .set({ status, updatedAt: sql`now()` })
    .where(sql`${t.slug} = ${slug}`)
    .returning({ databaseName: t.databaseName });
  if (!rows[0]) throw new Error(`No institute database for "${slug}".`);
  return rows[0].databaseName;
}
