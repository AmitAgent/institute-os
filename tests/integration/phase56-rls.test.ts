import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { roleNames, setUpRoles } from "../../scripts/db-roles";
import {
  createDb,
  setRequestScopeResolver,
  withAllTenants,
  withTenantScope,
  type DbHandle,
} from "@/lib/db";
import { resolveAccess } from "@/modules/identity-access/access";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 56 (ADR-0085): row-level security. Connected as the app's role, a query sees and writes only the rows of
 * the institute in scope; with no scope it sees nothing; the scope never leaks to the next use of a connection.
 */
let w: EducationWorld;
const names = roleNames(`r${process.pid}_`);
const passwords = {
  app: randomBytes(18).toString("base64url"),
  migrator: randomBytes(18).toString("base64url"),
  backup: randomBytes(18).toString("base64url"),
};
let app: DbHandle; // scope "request": nothing outside a request or an explicit scope
let appAll: DbHandle; // scope "all": scripts
const count = async (h: DbHandle, table: string) =>
  Number(
    (await h.pool.query(`select count(*)::int as n from "${table}"`)).rows[0].n,
  );

beforeAll(async () => {
  w = await educationWorld("p56rls");
  await setUpRoles(w.url, names, passwords);
  const url = new URL(w.url);
  url.username = names.app;
  url.password = passwords.app;
  app = createDb(url.toString(), { max: 1, scope: "request" });
  appAll = createDb(url.toString(), { max: 2 });
}, 300_000);

afterAll(async () => {
  setRequestScopeResolver(undefined);
  await app?.pool.end();
  await appAll?.pool.end();
  await w?.close();
  const admin = new Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  for (const role of Object.values(names))
    await admin.query(`DROP ROLE IF EXISTS "${role}"`);
  await admin.end();
});

describe("Phase 56: row-level security", () => {
  it("every table with a tenant_id has the policy switched on", async () => {
    const missing = await w.sql<{ table_name: string }>(`
      select c.table_name from information_schema.columns c
      join pg_class k on k.relname = c.table_name and k.relnamespace = 'public'::regnamespace and k.relkind = 'r'
      where c.table_schema = 'public' and c.column_name = 'tenant_id'
        and (not k.relrowsecurity or not exists (
          select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.table_name
            and p.policyname = 'tenant_scope'))`);
    expect(missing).toEqual([]);
    const [{ n }] = await w.sql<{ n: number }>(
      "select count(*)::int as n from pg_policies where policyname = 'tenant_scope'",
    );
    expect(n).toBeGreaterThan(150);
  });

  it("the app role with no scope sees no institute's rows", async () => {
    expect(await count(w.handle, "students")).toBeGreaterThan(0);
    expect(await count(app, "students")).toBe(0);
    expect(await count(app, "tenant_memberships")).toBe(0);
    expect(await count(app, "audit_logs")).toBe(0);
    // `tenants` itself has no policy: the host must be resolved before any scope exists.
    expect(await count(app, "tenants")).toBeGreaterThanOrEqual(2);
  });

  it("with an institute in scope it sees and changes only that institute's rows", async () => {
    const [{ n: alphaStudents }] = await w.sql<{ n: number }>(
      "select count(*)::int as n from students where tenant_id = $1",
      [w.ids.alpha],
    );
    await withTenantScope(w.ids.alpha!, async () => {
      expect(await count(app, "students")).toBe(alphaStudents);
      const tenants = await app.pool.query(
        "select distinct tenant_id from students",
      );
      expect(tenants.rows.map((r) => r.tenant_id)).toEqual([w.ids.alpha]);
      // Beta's rows cannot be changed or created from alpha's scope.
      const updated = await app.pool.query(
        "update tenant_settings set city = 'Moved' where tenant_id = $1",
        [w.ids.beta],
      );
      expect(updated.rowCount).toBe(0);
      await expect(
        app.pool.query(
          "insert into branches (tenant_id, name, code) values ($1, 'Smuggled', 'SMG')",
          [w.ids.beta],
        ),
      ).rejects.toThrow(/row-level security/);
    });
    // The connection was reused: the scope did not stay on it.
    expect(await count(app, "students")).toBe(0);
  });

  it("the app's code works under it: access is resolved for the institute in scope only", async () => {
    const ok = await withTenantScope(w.ids.alpha!, () =>
      resolveAccess(app.db, {
        userId: w.ctx.owner.userId,
        tenantId: w.ids.alpha!,
      }),
    );
    expect(ok.ok).toBe(true);
    // A bug that asks for another institute from alpha's scope finds no membership.
    const leak = await withTenantScope(w.ids.alpha!, () =>
      resolveAccess(app.db, {
        userId: w.ctx.ownerBeta.userId,
        tenantId: w.ids.beta!,
      }),
    );
    expect(leak.ok).toBe(false);
  });

  it("a request's scope comes from its host; cron and scripts ask for all institutes", async () => {
    setRequestScopeResolver(async () => ({
      kind: "tenant",
      tenantId: w.ids.beta!,
    }));
    const rows = await app.pool.query(
      "select distinct tenant_id from tenant_settings",
    );
    expect(rows.rows.map((r) => r.tenant_id)).toEqual([w.ids.beta]);
    setRequestScopeResolver(async () => null);
    expect(await count(app, "tenant_settings")).toBe(0);
    expect(
      await withAllTenants(() => count(app, "tenant_settings")),
    ).toBeGreaterThanOrEqual(2);
    expect(await count(appAll, "tenant_settings")).toBeGreaterThanOrEqual(2);
    // An explicit scope wins over the "all" default of a script's pool.
    expect(
      await withTenantScope(w.ids.beta!, () =>
        count(appAll, "tenant_settings"),
      ),
    ).toBe(1);
  });
});
