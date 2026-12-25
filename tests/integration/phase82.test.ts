import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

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

import { GET as photoRoute } from "@/app/branding/photos/[file]/route";
import { parseEnv } from "@/lib/env";
import { getPublicPhotos } from "@/modules/public-site/public-queries";
import { InstituteNotFoundError } from "@/modules/super-admin/institutes";
import { saveInstituteBranding } from "@/modules/super-admin/branding";
import {
  addWebsitePhoto,
  getInstituteWebsite,
  getWebsitePreview,
  makeMainPhoto,
  removeWebsitePhoto,
  saveWebsiteTemplate,
  WebsiteInputError,
} from "@/modules/super-admin/website";
import { getCurrentTenantResult } from "@/modules/tenancy/current";
import { testJpeg } from "../unit/tenancy/test-jpeg";
import { addInstitutes, freshDatabase } from "./fresh-db";

/** Phase 82 (ADR-0094): the website's template and photos, changed by the provider, shown only on that website. */
let w: Awaited<ReturnType<typeof freshDatabase>>;
let ids: string[];
const actor = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "me@provider.example",
  ip: null,
};
const add = (tone: number, description = `Photo ${tone}`, slug = "sunrise") =>
  addWebsitePhoto(actor, slug, {
    file: testJpeg({ tone, secret: "GPS 29.10 75.96" }),
    description,
    agreed: true,
  });
const template = async (slug: string) => {
  live.host = `${slug}.example.in`;
  const result = await getCurrentTenantResult();
  return result.ok ? result.config.branding.websiteTemplate : null;
};
const get = async (slug: string, path: string) => {
  live.host = `${slug}.example.in`;
  return photoRoute(new Request(`https://${live.host}${path}`), {
    params: Promise.resolve({ file: path.split("/").pop()! }),
  });
};

beforeAll(async () => {
  w = await freshDatabase("p82");
  live.env = parseEnv({ DATABASE_URL: w.url, APP_ENV: "test" });
  ids = await addInstitutes(w.sql, ["sunrise", "other"]);
}, 120_000);
afterAll(() => w?.drop());

describe("website templates and photos (82)", () => {
  it("every institute starts with today's look; a template changes one institute only", async () => {
    expect(await template("sunrise")).toBe("school");
    await saveWebsiteTemplate(actor, "sunrise", "modern");
    expect([await template("sunrise"), await template("other")]).toEqual([
      "modern",
      "school",
    ]);
    await expect(
      saveWebsiteTemplate(actor, "sunrise", "fancy"),
    ).rejects.toBeInstanceOf(WebsiteInputError);
    await expect(
      saveWebsiteTemplate(actor, "nobody", "modern"),
    ).rejects.toBeInstanceOf(InstituteNotFoundError);
  });

  it("changing name and colours keeps the template", async () => {
    await saveInstituteBranding(
      actor,
      "sunrise",
      {
        name: "Sunrise",
        brandName: "",
        shortName: "",
        tagline: "",
        primaryColor: "#0f766e",
        accentColor: "#c2410c",
      },
      null,
    );
    expect(await template("sunrise")).toBe("modern");
  });

  it("a photo is stored without camera data and served only on its own website", async () => {
    await add(1);
    const [photo] = await getPublicPhotos(w.handle.db, ids[0]!);
    const ok = await get("sunrise", photo!.src);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/jpeg");
    expect(ok.headers.get("x-content-type-options")).toBe("nosniff");
    const bytes = Buffer.from(await ok.arrayBuffer());
    expect(bytes.equals(testJpeg({ tone: 1 }))).toBe(true);
    expect((await get("other", photo!.src)).status).toBe(404);
    expect((await get("nobody", photo!.src)).status).toBe(404);
    expect((await get("sunrise", "/branding/photos/x.jpg")).status).toBe(404);
    expect(await getPublicPhotos(w.handle.db, ids[1]!)).toEqual([]);
  });

  it("needs a description, everyone's agreement and a real, new photo", async () => {
    const good = {
      file: testJpeg({ tone: 9 }),
      description: "Science lab",
      agreed: true,
    };
    for (const [bad, field] of [
      [{ agreed: false }, "agreed"],
      [{ description: "  " }, "description"],
      [{ description: "x".repeat(121) }, "description"],
      [{ file: new Uint8Array() }, "photo"],
      [{ file: Buffer.from("<svg/>") }, "photo"],
      [{ file: testJpeg({ tone: 1 }) }, "photo"],
    ] as const)
      await expect(
        addWebsitePhoto(actor, "sunrise", { ...good, ...bad }),
      ).rejects.toMatchObject({ name: "WebsiteInputError", field });
    expect((await getInstituteWebsite("sunrise")).photos).toHaveLength(1);
  });

  it("at most 8, also when they arrive together; any can be the main one; a removed one is gone at once", async () => {
    const results = await Promise.allSettled(
      [2, 3, 4, 5, 6, 7, 8, 10, 11].map((n) => add(n)),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(7);
    const { photos } = await getInstituteWebsite("sunrise");
    expect(photos).toHaveLength(8);
    const last = photos[7]!;
    // Another institute's page cannot touch it.
    await expect(
      removeWebsitePhoto(actor, "other", last.id),
    ).rejects.toBeInstanceOf(WebsiteInputError);
    await makeMainPhoto(actor, "sunrise", last.id);
    const after = (await getInstituteWebsite("sunrise")).photos;
    expect(after.map((p) => p.id)).toEqual([
      last.id,
      ...photos.slice(0, 7).map((p) => p.id),
    ]);
    await removeWebsitePhoto(actor, "sunrise", last.id);
    expect((await get("sunrise", `/branding/photos/${last.file}`)).status).toBe(
      404,
    );
  });

  it("the preview shows only what is public", async () => {
    await w.sql(
      "update tenant_settings set public_intro = 'Welcome', contact_phone = '+91 90000 00000' where tenant_id = $1",
      [ids[0]],
    );
    const page = await getWebsitePreview("sunrise");
    expect(page!.site).toMatchObject({ intro: "Welcome", contact: null });
    expect(page!.photos).toHaveLength(7);
  });

  it("each change is in both audit logs, without the file", async () => {
    const mine = await w.sql<{ action: string; n: number }>(
      "select action, count(*)::int as n from provider_audit_logs where outcome = 'done' and action like 'website.%' group by 1 order by 1",
    );
    expect(mine).toEqual([
      { action: "website.photo_added", n: 8 },
      { action: "website.photo_main", n: 1 },
      { action: "website.photo_removed", n: 1 },
      { action: "website.template", n: 1 },
    ]);
    const [theirs] = await w.sql<{ n: number; size: number }>(
      "select count(*)::int as n, max(length(new_values::text))::int as size from audit_logs where action like 'website.%'",
    );
    expect(theirs!.n).toBe(11);
    expect(theirs!.size).toBeLessThan(500);
  });
});
