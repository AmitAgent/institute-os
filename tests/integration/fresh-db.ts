import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { createDb, type DbHandle } from "@/lib/db";
import { templateClause } from "./template-db";

/** A migrated database of its own for one test file. */
export async function freshDatabase(prefix: string): Promise<{
  url: string;
  handle: DbHandle;
  sql: <T extends object>(text: string, values?: unknown[]) => Promise<T[]>;
  drop: () => Promise<void>;
}> {
  const adminUrl = process.env.DATABASE_URL!;
  const name = `institute_os_${prefix}_${process.pid}_${Date.now()}`;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const admin = async (text: string) => {
    const c = new Client({ connectionString: adminUrl });
    await c.connect();
    await c.query(text);
    await c.end();
  };
  await admin(`CREATE DATABASE "${name}"${templateClause()}`);
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    env: { ...process.env, DATABASE_URL: url.toString() },
    stdio: "pipe",
  });
  const handle = createDb(url.toString());
  return {
    url: url.toString(),
    handle,
    sql: async <T extends object>(text: string, values: unknown[] = []) =>
      (await handle.pool.query(text, values)).rows as T[],
    drop: async () => {
      await handle.pool.end();
      const globals = globalThis as Record<string, unknown>;
      for (const key of ["__instituteOsControl", "__instituteOsDb"]) {
        await (globals[key] as DbHandle | undefined)?.pool.end();
        delete globals[key];
      }
      await admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    },
  };
}

/** Institutes with settings and branding, by slug. Returns their ids in the same order. */
export async function addInstitutes(
  sql: Awaited<ReturnType<typeof freshDatabase>>["sql"],
  slugs: string[],
): Promise<string[]> {
  const ids: string[] = [];
  for (const slug of slugs) {
    const [t] = await sql<{ id: string }>(
      "insert into tenants (slug, name, primary_domain) values ($1, $1, $2) returning id",
      [slug, `${slug}.example.in`],
    );
    await sql("insert into tenant_settings (tenant_id) values ($1)", [t!.id]);
    await sql("insert into tenant_branding (tenant_id) values ($1)", [t!.id]);
    ids.push(t!.id);
  }
  return ids;
}
