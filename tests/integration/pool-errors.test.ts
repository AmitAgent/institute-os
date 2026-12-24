import { Client } from "pg";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createDb } from "@/lib/db";
import { templateClause } from "./template-db";

/**
 * An idle pooled connection that the server closes (restart, failover, a dropped database) must not crash the
 * process: the pool reports it and carries on.
 */
const adminUrl = process.env.DATABASE_URL!;
const name = `institute_os_poolerr_${process.pid}_${Date.now()}`;

afterAll(async () => {
  const a = new Client({ connectionString: adminUrl });
  await a.connect();
  await a.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await a.end();
});

describe("database pool", () => {
  it("survives the server closing an idle connection", async () => {
    const a = new Client({ connectionString: adminUrl });
    await a.connect();
    await a.query(`CREATE DATABASE "${name}"${templateClause()}`);
    const url = new URL(adminUrl);
    url.pathname = `/${name}`;
    const handle = createDb(url.toString(), { max: 2 });
    await handle.pool.query("select 1");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await a.query(
      "select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()",
      [name],
    );
    await a.end();
    await vi.waitFor(() =>
      expect(logged).toHaveBeenCalledWith("database_pool_error", "57P01"),
    );
    // The next query gets a fresh connection.
    expect((await handle.pool.query("select 1 as ok")).rows[0].ok).toBe(1);
    logged.mockRestore();
    await handle.pool.end();
  });
});
