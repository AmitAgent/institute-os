import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  DepartureError,
  eraseInstitute,
  exportInstitute,
  registerDeparture,
  tenantTables,
} from "@/modules/tenancy/departure";
import { createDb, type DbHandle } from "@/lib/db";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 56 (ADR-0084): an institute that leaves is suspended, exported in full, and erased only after the grace
 * period and an export; another institute in the same database keeps every row.
 */
let w: EducationWorld;
const db = () => w.handle.db;
/** Erasure runs as a superuser (it switches triggers off for its transaction), whatever role the tests use. */
let admin: DbHandle;
let alphaSlug = "";

async function rowsOf(tenantId: string): Promise<number> {
  let total = 0;
  for (const table of await tenantTables(db())) {
    const [r] = await w.sql<{ n: number }>(
      `select count(*)::int as n from "${table}" where tenant_id = $1`,
      [tenantId],
    );
    total += r!.n;
  }
  return total;
}

beforeAll(async () => {
  w = await educationWorld("p56d");
  admin = createDb(w.url, { max: 2 });
  const [t] = await w.sql<{ slug: string }>(
    "select slug from tenants where id = $1",
    [w.ids.alpha],
  );
  alphaSlug = t!.slug;
}, 300_000);
afterAll(async () => {
  await admin?.pool.end();
  await w?.close();
});

describe("Phase 56: an institute leaves", () => {
  it("records the departure, with at least 30 days of grace, and suspends the institute", async () => {
    await expect(
      registerDeparture(db(), alphaSlug, {
        requestedOn: "2027-01-10",
        graceDays: 7,
        note: "x",
      }),
    ).rejects.toBeInstanceOf(DepartureError);
    const { eraseAfter } = await registerDeparture(db(), alphaSlug, {
      requestedOn: "2027-01-10",
      graceDays: 30,
      note: "Owner's letter of 10 January",
    });
    expect(eraseAfter).toBe("2027-02-09");
    const rows = await w.sql<{ id: string; status: string }>(
      "select id, status from tenants order by slug",
    );
    expect(rows.find((r) => r.id === w.ids.alpha)!.status).toBe("suspended");
    expect(rows.find((r) => r.id === w.ids.beta)!.status).toBe("active");
  });

  it("refuses to erase before an export, then exports every table with a manifest", async () => {
    await expect(
      eraseInstitute(admin.db, null, alphaSlug, {
        today: "2027-03-01",
        note: "",
      }),
    ).rejects.toThrow(/export/);
    const out = mkdtempSync(join(tmpdir(), "export-"));
    const { dir, manifest, manifestSha256 } = await exportInstitute(
      db(),
      null,
      alphaSlug,
      out,
    );
    expect(manifestSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(manifest.tables.students!.rows).toBeGreaterThan(0);
    expect(manifest.tables.student_enrollments!.rows).toBeGreaterThan(0);
    expect(Object.keys(manifest.tables)).toEqual(
      expect.arrayContaining([
        "tenants",
        "users",
        "audit_logs",
        "attendance_sessions",
      ]),
    );
    const students = readFileSync(
      join(dir, "tables", "students.ndjson"),
      "utf8",
    );
    expect(students).toContain("Aarav");
    // Only this institute's rows, and logins without passwords.
    expect(students).not.toContain(w.ids.beta!);
    const users = readFileSync(join(dir, "tables", "users.ndjson"), "utf8");
    expect(users).not.toMatch(/password|owner-beta@/);
    expect(existsSync(join(dir, "manifest.json"))).toBe(true);
  });

  it("erases only after the grace period, removes every row of the institute and nothing of the other", async () => {
    const betaBefore = await rowsOf(w.ids.beta!);
    expect(await rowsOf(w.ids.alpha!)).toBeGreaterThan(0);
    await expect(
      eraseInstitute(admin.db, null, alphaSlug, {
        today: "2027-02-08",
        note: "",
      }),
    ).rejects.toThrow(/grace period runs until 2027-02-09/);
    const result = await eraseInstitute(admin.db, null, alphaSlug, {
      today: "2027-02-09",
      note: "Confirmation emailed to the owner",
    });
    expect(result.rows).toBeGreaterThan(0);
    expect(result.usersRemoved).toBeGreaterThan(0);
    expect(await rowsOf(w.ids.alpha!)).toBe(0);
    expect(await rowsOf(w.ids.beta!)).toBe(betaBefore);
    const [tenant] = await w.sql("select 1 from tenants where id = $1", [
      w.ids.alpha,
    ]);
    expect(tenant).toBeUndefined();
    // The beta owner's login stays; alpha-only logins are gone.
    const users = await w.sql<{ id: string }>("select id from users");
    const ids = users.map((u) => u.id);
    expect(ids).toContain(w.ctx.ownerBeta.userId);
    expect(ids).not.toContain(w.ctx.teacherA.userId);
    const [ledger] = await w.sql<{ slug: string; rows: number }>(
      "select slug, rows from erased_institutes where former_tenant_id = $1",
      [w.ids.alpha],
    );
    expect(ledger).toEqual({ slug: alphaSlug, rows: result.rows });
    // Guards are back on afterwards: beta's audit log still refuses deletion.
    await expect(
      w.sql("delete from audit_logs where tenant_id = $1", [w.ids.beta]),
    ).rejects.toThrow();
  });
});
