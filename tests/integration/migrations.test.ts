import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Builds a brand-new database from migrations, seeds it, and checks the Phase 03 acceptance criteria.
 * Needs DATABASE_URL pointing at a PostgreSQL server where the user may CREATE DATABASE
 * (the database named in the URL is only used to connect; a throwaway database is created and dropped).
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_test_${process.pid}_${Date.now()}`;
const testUrl = (() => {
  const url = new URL(adminUrl);
  url.pathname = `/${testDbName}`;
  return url.toString();
})();

function runScript(script: string, extraEnv: Record<string, string> = {}) {
  return execFileSync("npx", ["tsx", script], {
    env: {
      ...process.env,
      DATABASE_URL: testUrl,
      APP_ENV: "test",
      NODE_ENV: "test",
      ...extraEnv,
    },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function withTestDb<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: testUrl });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

beforeAll(async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${testDbName}"`);
  await admin.end();
});

afterAll(async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("clean database rebuild", () => {
  it("applies all migrations to an empty database, and re-running is a no-op", async () => {
    runScript("scripts/migrate.ts");
    runScript("scripts/migrate.ts");
    await withTestDb(async (client) => {
      const tables = await client.query(
        "select table_name from information_schema.tables where table_schema = 'public' order by 1",
      );
      // Baseline contains no domain tables.
      expect(tables.rows.map((r) => r.table_name)).toEqual(["app_meta"]);
      const applied = await client.query(
        "select count(*)::int as n from drizzle.__drizzle_migrations",
      );
      expect(applied.rows[0].n).toBe(1);
      const version = await client.query(
        "select value from app_meta where key = 'schema.conventions_version'",
      );
      expect(version.rows[0].value).toBe("1");
    });
  });

  it("seeds reproducibly: seeding twice creates no duplicates and does not touch updated_at", async () => {
    runScript("scripts/seed.ts");
    const first = await withTestDb(
      async (c) =>
        (
          await c.query(
            "select key, value, updated_at from app_meta order by key",
          )
        ).rows,
    );
    runScript("scripts/seed.ts");
    const second = await withTestDb(
      async (c) =>
        (
          await c.query(
            "select key, value, updated_at from app_meta order by key",
          )
        ).rows,
    );
    expect(second).toEqual(first);
    expect(first.map((r) => r.key)).toEqual([
      "schema.conventions_version",
      "seed.data_classification",
      "seed.dataset",
    ]);
  });

  it("refuses to seed when the production flag is set, and writes nothing", async () => {
    await withTestDb((c) =>
      c.query("delete from app_meta where key like 'seed.%'"),
    );
    expect(() =>
      runScript("scripts/seed.ts", { APP_ENV: "production" }),
    ).toThrow(/production/);
    expect(() =>
      runScript("scripts/seed.ts", { NODE_ENV: "production" }),
    ).toThrow(/production/);
    const rows = await withTestDb(
      async (c) =>
        (await c.query("select key from app_meta where key like 'seed.%'"))
          .rows,
    );
    expect(rows).toEqual([]);
  });

  it("refuses to reset when the production flag is set", () => {
    expect(() =>
      runScript("scripts/db-reset.ts", { APP_ENV: "production" }),
    ).toThrow(/production/);
  });
});

describe("conventions", () => {
  it("set_updated_at trigger bumps updated_at even for raw SQL updates", async () => {
    await withTestDb(async (c) => {
      await c.query(
        "insert into app_meta (key, value) values ('test.trigger', 'a')",
      );
      await c.query(
        "update app_meta set created_at = now() - interval '1 day', updated_at = now() - interval '1 day' where key = 'test.trigger'",
      );
      // The trigger overrides an explicit updated_at on UPDATE; check a plain value update too.
      await c.query(
        "update app_meta set value = 'b' where key = 'test.trigger'",
      );
      const { rows } = await c.query(
        "select updated_at > created_at + interval '12 hours' as bumped from app_meta where key = 'test.trigger'",
      );
      expect(rows[0].bumped).toBe(true);
    });
  });

  it("the documented down path removes everything the baseline created", async () => {
    const down = readFileSync(
      "drizzle/down/0000_baseline_conventions.down.sql",
      "utf8",
    );
    await withTestDb(async (c) => {
      await c.query(down);
      const objects = await c.query(
        `select
           (select count(*)::int from information_schema.tables where table_schema = 'public') as tables,
           (select count(*)::int from pg_proc where proname = 'set_updated_at') as functions`,
      );
      expect(objects.rows[0]).toEqual({ tables: 0, functions: 0 });
    });
  });
});
