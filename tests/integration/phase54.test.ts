import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "@/lib/db";
import {
  dataSafetyAlerts,
  databaseRoleIssues,
  newestBackupAgeHours,
} from "@/modules/operations/data-safety";
import { roleNames, setUpRoles } from "../../scripts/db-roles";

/**
 * Phase 54 (ADR-0083): separate database roles. A throwaway database gets the three roles (with a test prefix, so
 * no real role is touched), is migrated by the migrator only, and each role can do exactly its job.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const dbName = `institute_os_roles_${process.pid}_${Date.now()}`;
const prefix = `t${process.pid}_`;
const names = roleNames(prefix);
const passwords = {
  app: randomBytes(24).toString("base64url"),
  migrator: randomBytes(24).toString("base64url"),
  backup: randomBytes(24).toString("base64url"),
};
const urlFor = (user?: string, password?: string) => {
  const url = new URL(adminUrl);
  url.pathname = `/${dbName}`;
  if (user) {
    url.username = user;
    url.password = password!;
  }
  return url.toString();
};
const ownerUrl = urlFor();
const appUrl = urlFor(names.app, passwords.app);
const migratorUrl = urlFor(names.migrator, passwords.migrator);
const backupUrl = urlFor(names.backup, passwords.backup);

async function as<T>(url: string, fn: (c: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

const migrate = (env: Record<string, string>) =>
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    env: { ...process.env, APP_ENV: "test", NODE_ENV: "test", ...env },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

beforeAll(async () => {
  await as(adminUrl, (c) => c.query(`CREATE DATABASE "${dbName}"`));
}, 60_000);

afterAll(async () => {
  await as(adminUrl, async (c) => {
    await c.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    for (const role of Object.values(names)) {
      // Default privileges live in the dropped database; the roles themselves are cluster-wide.
      await c.query(`DROP ROLE IF EXISTS "${role}"`);
    }
  });
});

describe("Phase 54: database roles", () => {
  it("sets up the roles on an empty database, and the migrator builds the schema", async () => {
    const done = await setUpRoles(ownerUrl, names, passwords);
    expect(done).toContain(`created ${names.app}`);
    expect(JSON.stringify(done)).not.toContain(passwords.app);
    const out = migrate({
      DATABASE_URL: appUrl,
      MIGRATION_DATABASE_URL: migratorUrl,
    });
    expect(out).toMatch(/Migrations applied/);
    // backup_reader can dump it all at once, before db:roles runs again: the migration journal came later (Phase 78).
    await as(backupUrl, async (c) => {
      await c.query("select count(*) from drizzle.__drizzle_migrations");
      await c.query(
        "select last_value from drizzle.__drizzle_migrations_id_seq",
      );
    });
    // Re-running is safe and needs no passwords once the roles exist.
    await setUpRoles(ownerUrl, names, {});
  }, 180_000);

  it("app_rw reads and writes rows but cannot change the schema or the audit log", async () => {
    await as(appUrl, async (c) => {
      await c.query("select count(*) from tenants");
      await c.query(
        "insert into tenants (slug, name) values ('roles-check', 'Roles check')",
      );
      await c.query(
        "update tenants set name = 'Roles check 2' where slug = 'roles-check'",
      );
      await expect(c.query("create table x (id int)")).rejects.toThrow(
        /permission denied/,
      );
      await expect(c.query("drop table tenants")).rejects.toThrow(
        /must be owner/,
      );
      await expect(
        c.query("alter table tenants add column x int"),
      ).rejects.toThrow(/must be owner/);
      await expect(c.query("truncate students")).rejects.toThrow(
        /permission denied/,
      );
      await expect(
        c.query("update audit_logs set action = 'x'"),
      ).rejects.toThrow(/permission denied/);
      await expect(
        c.query("select * from drizzle.__drizzle_migrations"),
      ).rejects.toThrow(/permission denied/);
    });
    const { db, pool } = createDb(appUrl, { max: 1 });
    try {
      expect(await databaseRoleIssues(db)).toEqual([]);
      expect(await dataSafetyAlerts(db, { serverEnv: true })).toEqual([]);
    } finally {
      await pool.end();
    }
  });

  it("the migrator owns everything, so ops:check flags it if the app ever connects as it", async () => {
    const { db, pool } = createDb(migratorUrl, { max: 1 });
    try {
      const issues = await databaseRoleIssues(db);
      expect(issues).toEqual(
        expect.arrayContaining(["may_create_in_schema", "owns_tables"]),
      );
      const [alert] = await dataSafetyAlerts(db, { serverEnv: true });
      expect(alert!.code).toBe("db_role_too_powerful");
      // Local development is not checked.
      expect(await dataSafetyAlerts(db, { serverEnv: false })).toEqual([]);
    } finally {
      await pool.end();
    }
    const owners = await as(ownerUrl, (c) =>
      c.query<{ owner: string }>(
        "select distinct tableowner as owner from pg_tables where schemaname in ('public', 'drizzle')",
      ),
    );
    expect(owners.rows.map((r) => r.owner)).toEqual([names.migrator]);
  });

  it("backup_reader only reads, including what a later migration adds", async () => {
    await as(migratorUrl, (c) =>
      c.query("create table later_table (id int primary key)"),
    );
    await as(backupUrl, async (c) => {
      await c.query("select count(*) from tenants");
      await c.query("select count(*) from later_table");
      await c.query("select count(*) from drizzle.__drizzle_migrations");
      await expect(
        c.query("insert into later_table values (1)"),
      ).rejects.toThrow(/permission denied/);
    });
    await as(appUrl, (c) => c.query("insert into later_table values (1)"));
    await as(migratorUrl, (c) => c.query("drop table later_table"));
  });

  it("ops:check warns when the newest backup is missing or older than 26 hours", async () => {
    const dir = mkdtempSync(join(tmpdir(), "backups-"));
    expect(newestBackupAgeHours(dir)).toBeNull();
    mkdirSync(join(dir, "daily"));
    const file = join(dir, "daily", "institute_os__2026-12-24T0230Z.dump.age");
    writeFileSync(file, "x");
    const now = new Date();
    utimesSync(file, now, new Date(now.getTime() - 30 * 3_600_000));
    const { db, pool } = createDb(appUrl, { max: 1 });
    try {
      expect(
        (await dataSafetyAlerts(db, { serverEnv: false, backupDir: dir })).map(
          (a) => a.code,
        ),
      ).toEqual(["backup_stale"]);
      utimesSync(file, now, now);
      expect(
        await dataSafetyAlerts(db, { serverEnv: false, backupDir: dir }),
      ).toEqual([]);
      expect(
        (
          await dataSafetyAlerts(db, {
            serverEnv: false,
            backupDir: join(dir, "none"),
          })
        ).map((a) => a.code),
      ).toEqual(["backup_missing"]);
    } finally {
      await pool.end();
    }
  });
});
