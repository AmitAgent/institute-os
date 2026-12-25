import { execFileSync } from "node:child_process";
import { deflateSync } from "node:zlib";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { templateClause } from "./template-db";

vi.mock("server-only", () => ({}));
const live = vi.hoisted(() => ({
  env: {} as Record<string, unknown>,
  host: "",
}));
vi.mock("@/lib/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/env")>()),
  getEnv: () => live.env,
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: live.host }),
}));

import { GET as logoRoute } from "@/app/branding/logo/[file]/route";
import { createDb, type DbHandle } from "@/lib/db";
import { parseEnv } from "@/lib/env";
import { renderReportCardPdf } from "@/modules/examinations/report-card-pdf";
import {
  BrandingInputError,
  getInstituteBranding,
  getInstituteLogo,
  saveInstituteBranding,
  type BrandingInput,
} from "@/modules/super-admin/branding";
import { InstituteNotFoundError } from "@/modules/super-admin/institutes";
import { getCurrentTenantResult } from "@/modules/tenancy/current";

/**
 * Phase 81 (ADR-0093): the provider changes an institute's name, tagline, colours and logo; the screens' own tenant
 * lookup shows them on the next request; the logo is served only on that institute's host.
 */
const adminUrl = process.env.DATABASE_URL!;
const testDbName = `institute_os_p81_${process.pid}_${Date.now()}`;
const testUrl = (() => {
  const url = new URL(adminUrl);
  url.pathname = `/${testDbName}`;
  return url.toString();
})();
let handle: DbHandle;
const globals = globalThis as Record<string, unknown>;
const actor = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "me@provider.example",
  ip: null,
};
const sql = async <T extends object>(text: string, values: unknown[] = []) =>
  (await handle.pool.query(text, values)).rows as T[];

/** A real one-colour PNG. */
function png(side: number, color: [number, number, number]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    let crc = 0xffffffff;
    for (const byte of body) crc = crcTable[(crc ^ byte) & 255]! ^ (crc >>> 8);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(side, 0);
  head.writeUInt32BE(side, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([
    Buffer.from([0]),
    ...Array.from({ length: side }, () => Buffer.from(color)),
  ]);
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(Buffer.concat(Array(side).fill(row)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const input = (extra: Partial<BrandingInput> = {}): BrandingInput => ({
  name: "Sunrise School",
  brandName: "",
  shortName: "Sunrise",
  tagline: "Learn well",
  primaryColor: "#0F766E",
  accentColor: "#c2410c",
  ...extra,
});
/** What every layout reads for this host. */
async function shown(slug: string) {
  live.host = `${slug}.example.in`;
  const result = await getCurrentTenantResult();
  if (!result.ok) throw new Error(result.reason);
  return result.config;
}
const fetchLogo = async (slug: string, path: string) => {
  live.host = `${slug}.example.in`;
  return logoRoute(new Request(`https://${live.host}${path}`), {
    params: Promise.resolve({ file: path.split("/").pop()! }),
  });
};

beforeAll(async () => {
  const c = new Client({ connectionString: adminUrl });
  await c.connect();
  await c.query(`CREATE DATABASE "${testDbName}"${templateClause()}`);
  await c.end();
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    env: { ...process.env, DATABASE_URL: testUrl },
    stdio: "pipe",
  });
  handle = createDb(testUrl);
  live.env = parseEnv({ DATABASE_URL: testUrl, APP_ENV: "test" });
  for (const slug of ["sunrise", "other"]) {
    const [t] = await sql<{ id: string }>(
      "insert into tenants (slug, name, primary_domain) values ($1, $1, $2) returning id",
      [slug, `${slug}.example.in`],
    );
    await sql("insert into tenant_settings (tenant_id) values ($1)", [t!.id]);
    // "sunrise" starts without a branding row, as a new institute may.
    if (slug === "other")
      await sql("insert into tenant_branding (tenant_id) values ($1)", [t!.id]);
  }
}, 120_000);

afterAll(async () => {
  await handle?.pool.end();
  for (const key of ["__instituteOsControl", "__instituteOsDb"])
    await (globals[key] as DbHandle | undefined)?.pool.end();
  const c = new Client({ connectionString: adminUrl });
  await c.connect();
  await c.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await c.end();
});

describe("branding from the super admin (81)", () => {
  const red = png(16, [200, 0, 0]);
  const blue = png(16, [0, 0, 200]);

  it("saves everything together; the next request of that institute shows it, no other institute changes", async () => {
    const saved = await saveInstituteBranding(actor, "sunrise", input(), red);
    expect(await shown("sunrise")).toMatchObject({
      name: "Sunrise School",
      branding: {
        brandName: null,
        shortName: "Sunrise",
        tagline: "Learn well",
        primaryColor: "#0f766e",
        accentColor: "#c2410c",
        logoPath: saved.logoPath,
      },
    });
    expect(await shown("other")).toMatchObject({
      name: "other",
      branding: { logoPath: null, primaryColor: "#1e3a8a" },
    });
  });

  it("the logo comes from the institute's own host only, as a plain image", async () => {
    const { logoPath } = await getInstituteBranding("sunrise");
    const ok = await fetchLogo("sunrise", logoPath!);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/png");
    expect(ok.headers.get("x-content-type-options")).toBe("nosniff");
    expect(ok.headers.get("cache-control")).toContain("immutable");
    expect(Buffer.from(await ok.arrayBuffer()).equals(red)).toBe(true);
    expect((await fetchLogo("other", logoPath!)).status).toBe(404);
    expect((await fetchLogo("nobody", logoPath!)).status).toBe(404);
    for (const bad of ["/branding/logo/x.png", "/branding/logo/..%2f..%2fetc"])
      expect((await fetchLogo("sunrise", bad)).status).toBe(404);
    expect(await getInstituteLogo("other", logoPath)).toBeNull();
  });

  it("keeps the logo when no file is chosen; a new one has a new address; it can be removed", async () => {
    const before = (await getInstituteBranding("sunrise")).logoPath!;
    await saveInstituteBranding(
      actor,
      "sunrise",
      input({ tagline: "New" }),
      null,
    );
    expect((await getInstituteBranding("sunrise")).logoPath).toBe(before);
    const { logoPath } = await saveInstituteBranding(
      actor,
      "sunrise",
      input(),
      blue,
    );
    expect(logoPath).not.toBe(before);
    expect((await fetchLogo("sunrise", before)).status).toBe(404);
    await saveInstituteBranding(actor, "sunrise", input(), "remove");
    expect((await shown("sunrise")).branding.logoPath).toBeNull();
    expect(await sql("select 1 from institute_logos")).toEqual([]);
  });

  it("refuses a wrong file or value and changes nothing", async () => {
    const before = await getInstituteBranding("sunrise");
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>');
    const wide = Buffer.from(red);
    wide.writeUInt32BE(5000, 16);
    for (const file of [
      svg,
      Buffer.from("GIF89a..............................."),
      red.subarray(0, 20),
      Buffer.concat([red, Buffer.alloc(200 * 1024)]),
      wide,
    ])
      await expect(
        saveInstituteBranding(actor, "sunrise", input({ name: "X" }), file),
      ).rejects.toMatchObject({
        name: "BrandingInputError",
        fieldErrors: { logo: expect.stringMatching(/logo/) },
      });
    for (const bad of [
      { name: " " },
      { primaryColor: "red" },
      { accentColor: "#fff;background:url(x)" },
      { tagline: "x".repeat(161) },
    ])
      await expect(
        saveInstituteBranding(actor, "sunrise", input(bad), null),
      ).rejects.toBeInstanceOf(BrandingInputError);
    await expect(
      saveInstituteBranding(actor, "nobody", input(), null),
    ).rejects.toBeInstanceOf(InstituteNotFoundError);
    expect(await getInstituteBranding("sunrise")).toEqual(before);
  });

  it("is in the institute's audit log and the provider's, without the file", async () => {
    const [mine] = await sql<{ n: number; size: number }>(
      "select count(*)::int as n, max(length(details::text))::int as size from provider_audit_logs where action = 'branding.save' and outcome = 'done'",
    );
    expect(mine!.n).toBe(4);
    const theirs = await sql<{ previous_values: { name: string } }>(
      "select previous_values from audit_logs where action = 'branding.changed' order by created_at",
    );
    expect(theirs).toHaveLength(4);
    expect(theirs[0]!.previous_values.name).toBe("sunrise");
    const [largest] = await sql<{ size: number }>(
      "select max(length(new_values::text))::int as size from audit_logs",
    );
    expect(largest!.size).toBeLessThan(1000);
  });

  it("a report card prints the uploaded logo", async () => {
    const card = {
      institute: {
        name: "Sunrise School",
        details: [],
        logoPath: "/branding/logo/x.png",
      },
      title: "Report card",
      fields: [],
      head: ["Subject"],
      rows: [["English"]],
      totals: [],
      attendance: null,
      remark: null,
      signatures: [],
      footer: "",
    };
    const at = new Date("2026-12-25T00:00:00Z");
    const plain = await renderReportCardPdf(card, at);
    const withLogo = await renderReportCardPdf(card, at, red);
    expect(plain.includes("/Subtype /Image")).toBe(false);
    expect(withLogo.includes("/Subtype /Image")).toBe(true);
  });
});
