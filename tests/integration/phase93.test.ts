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

import { GET as photoRoute } from "@/app/branding/sign-in/[file]/route";
import { createDb, type DbHandle } from "@/lib/db";
import { parseEnv } from "@/lib/env";
import {
  renderReceiptPdf,
  type ReceiptDocument,
} from "@/modules/finance/receipt-pdf";
import { renderDocumentPdf } from "@/modules/students/certificate-pdf";
import {
  getInstituteBranding,
  getInstituteSignInPhoto,
  saveInstituteBranding,
  type BrandingInput,
  type SignInPhotoChange,
} from "@/modules/super-admin/branding";
import { getCurrentTenantResult } from "@/modules/tenancy/current";
import { loadPaperBrand } from "@/modules/tenancy/paper-brand";
import { testJpeg } from "../unit/tenancy/test-jpeg";

/** Phase 93 (ADR-0102): each institute's theme, welcome line and sign-in photo, and its look on paper. */
const adminUrl = process.env.DATABASE_URL!;
const testDbName = `institute_os_p93_${process.pid}_${Date.now()}`;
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

describe("theme, welcome line and sign-in photo (93)", () => {
  const photo = testJpeg({ secret: "GPS-SECRET" });
  const fetchPhoto = async (slug: string, path: string) => {
    live.host = `${slug}.example.in`;
    return photoRoute(new Request(`https://${live.host}${path}`), {
      params: Promise.resolve({ file: path.split("/").pop()! }),
    });
  };
  const save = (
    extra: Record<string, string>,
    change: SignInPhotoChange = null,
  ) =>
    saveInstituteBranding(
      actor,
      "sunrise",
      input(extra) as never,
      null,
      change,
    );

  it("every institute starts with modern; a choice is shown to that institute only", async () => {
    await save({}); // saved without a choice, as before this phase
    expect((await shown("sunrise")).branding.theme).toBe("modern");
    await save({ theme: "classic", welcomeLine: "नमस्ते" });
    expect((await shown("sunrise")).branding).toMatchObject({
      theme: "classic",
      welcomeLine: "नमस्ते",
    });
    expect((await shown("other")).branding).toMatchObject({
      theme: "modern",
      welcomeLine: null,
    });
    await save({}); // left out: kept
    expect((await shown("sunrise")).branding).toMatchObject({
      theme: "classic",
      welcomeLine: "नमस्ते",
    });
  });

  it("refuses colours nobody can read, an unknown theme, and a photo without agreement", async () => {
    const before = await getInstituteBranding("sunrise");
    for (const [bad, field] of [
      [{ primaryColor: "#e8a917" }, "primaryColor"],
      [{ primaryColor: "#ffffff" }, "primaryColor"],
      [{ accentColor: "#7f7f7f" }, "accentColor"],
      [{ theme: "neon" }, "theme"],
      [{ welcomeLine: "x".repeat(161) }, "welcomeLine"],
    ] as const)
      await expect(save(bad)).rejects.toMatchObject({
        name: "BrandingInputError",
        fieldErrors: { [field]: expect.any(String) },
      });
    for (const change of [
      { file: photo, agreed: false },
      { file: Buffer.from("not a photo at all, only text"), agreed: true },
    ])
      await expect(save({}, change)).rejects.toMatchObject({
        fieldErrors: { signInPhoto: expect.any(String) },
      });
    expect(await getInstituteBranding("sunrise")).toEqual(before);
    expect(await sql("select 1 from institute_signin_photos")).toEqual([]);
  });

  it("serves the photo from the institute's own host only, without the camera's data, until it is removed", async () => {
    await save({}, { file: photo, agreed: true });
    const path = (await shown("sunrise")).branding.signInPhotoPath!;
    const ok = await fetchPhoto("sunrise", path);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/jpeg");
    expect(Buffer.from(await ok.arrayBuffer()).includes("GPS-SECRET")).toBe(
      false,
    );
    expect((await fetchPhoto("other", path)).status).toBe(404);
    expect(
      (await fetchPhoto("sunrise", "/branding/sign-in/x.jpg")).status,
    ).toBe(404);
    expect(await getInstituteSignInPhoto("other")).toBeNull();
    expect((await getInstituteSignInPhoto("sunrise"))!.contentType).toBe(
      "image/jpeg",
    );

    await save({});
    expect((await shown("sunrise")).branding.signInPhotoPath).toBe(path);
    await save({}, "remove");
    expect((await shown("sunrise")).branding.signInPhotoPath).toBeNull();
    expect((await fetchPhoto("sunrise", path)).status).toBe(404);
  });

  it("the agreement is in the provider's audit log; the photo is in neither log", async () => {
    const agreed = await sql<{ d: string }>(
      "select details::text as d from provider_audit_logs where action = 'branding.save' and outcome = 'started' and details::text like '%everyoneAgreed%'",
    );
    expect(agreed).toHaveLength(1);
    const [largest] = await sql<{ size: number }>(
      "select greatest((select max(length(new_values::text)) from audit_logs), (select max(length(details::text)) from provider_audit_logs))::int as size",
    );
    expect(largest!.size).toBeLessThan(1500);
  });
});

describe("the look on paper (93)", () => {
  it("receipts and ID cards print the logo; without one they are still made", async () => {
    const red = png(16, [200, 0, 0]);
    await saveInstituteBranding(actor, "sunrise", input(), red);
    const [t] = await sql<{ id: string }>(
      "select id from tenants where slug = 'sunrise'",
    );
    const brand = (await loadPaperBrand(handle.db, t!.id))!;
    expect(brand.color).toBe("#0f766e");
    expect(brand.logo!.equals(red)).toBe(true);

    const at = new Date("2026-12-25T00:00:00Z");
    const receipt: ReceiptDocument = {
      institute: { name: "Sunrise School", details: ["Main road"] },
      title: "Fee receipt",
      voidNotice: null,
      fields: [["Receipt", "R-1"]],
      table: { head: ["A", "B", "C", "D"], rows: [], empty: "None" },
      totals: [["Total", "100"]],
      footer: "",
    };
    const card = {
      kind: "id_card",
      institute: "Sunrise School",
      instituteContact: "",
      fullName: "Example Student",
      admissionNumber: "A-1",
      group: "Batch",
      cardNumber: "ID-1",
      validUntil: "2027-03-31",
      code: "ABCD",
      active: true,
    } as const;
    for (const print of [
      (b: typeof brand | null) => renderReceiptPdf(receipt, at, b),
      (b: typeof brand | null) =>
        renderDocumentPdf(card, "https://sunrise.example.in/verify", b),
    ]) {
      expect((await print(brand)).includes("/Subtype /Image")).toBe(true);
      expect((await print(null)).includes("/Subtype /Image")).toBe(false);
      const broken = await print({ ...brand, logo: Buffer.from("broken") });
      expect(broken.subarray(0, 4).toString()).toBe("%PDF");
    }
  });
});
