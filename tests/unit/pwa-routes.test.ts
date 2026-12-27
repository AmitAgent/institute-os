// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pngDimensions } from "./tenancy/png";
import { record } from "./tenancy/fixtures";

const state = vi.hoisted(() => ({
  tenant: null as unknown,
  loads: 0,
  logo: null as Buffer | null,
}));
vi.mock("@/modules/tenancy/current", () => ({
  getCurrentTenantResult: async () => state.tenant,
}));
vi.mock("@/lib/db", async (original) => ({
  ...(await original<object>()),
  getDb: () => ({}),
  withTenantScope: (_id: string, run: () => unknown) => run(),
}));
vi.mock("@/modules/tenancy/logo", async (original) => ({
  ...(await original<object>()),
  loadLogo: async () => {
    state.loads++;
    return state.logo ? { bytes: state.logo, contentType: "image/png" } : null;
  },
}));
import { GET as icon } from "@/app/branding/app-icon/[key]/[file]/route";
import { GET as manifest } from "@/app/app.webmanifest/route";
import { GET as sw } from "@/app/sw.js/route";
import { APP_ICONS, appIconKey } from "@/modules/pwa";
import type { TenantConfig } from "@/modules/tenancy";
import { parseTenantRecord } from "@/modules/tenancy/validators";

let n = 0;
/** A new institute each time, because drawn icons are kept in memory. */
function use(branding: Record<string, unknown>): TenantConfig {
  const parsed = parseTenantRecord(
    record({ branding: { ...record().branding!, ...branding } }),
  );
  if (parsed.kind !== "ok") throw new Error("fixture must be valid");
  const config = { ...parsed.config, id: `tenant-${n++}` };
  state.tenant = { ok: true, config };
  return config;
}
const get = (key: string, file: string) =>
  icon(new Request("http://x"), { params: Promise.resolve({ key, file }) });
beforeEach(() => {
  state.loads = 0;
  state.logo = null;
});

describe("app icons", () => {
  it("draws every size from a logo that ships with the app", async () => {
    const t = use({ logoPath: "/tenants/amit-coaching-hansi/logo.png" });
    for (const [file, { size }] of Object.entries(APP_ICONS)) {
      const r = await get(appIconKey(t), file);
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toBe("image/png");
      expect(r.headers.get("cache-control")).toContain("immutable");
      expect(pngDimensions(Buffer.from(await r.arrayBuffer()))).toEqual([
        size,
        size,
      ]);
    }
  });

  it("draws once and keeps it, also when many ask together", async () => {
    const t = use({ logoPath: null });
    await Promise.all(
      Array.from({ length: 5 }, () => get(appIconKey(t), "icon-192.png")),
    );
    expect(state.loads).toBe(1);
  });

  it("falls back to letters when there is no logo, or it cannot be drawn", async () => {
    const plain = use({ logoPath: null });
    const a = await get(appIconKey(plain), "maskable-192.png");
    expect(a.status).toBe(200);
    const broken = use({ logoPath: `/branding/logo/${"a".repeat(64)}.png` });
    // A right header and nothing after it.
    state.logo = Buffer.concat([
      Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"),
      Buffer.from("00000040000000400806000000", "hex"),
      Buffer.alloc(40),
    ]);
    const b = await get(appIconKey(broken), "maskable-192.png");
    expect(b.status).toBe(200);
    expect(pngDimensions(Buffer.from(await b.arrayBuffer()))).toEqual([
      192, 192,
    ]);
  });

  it("answers 404 for another key, file or institute, and draws nothing", async () => {
    const mine = appIconKey(use({ shortName: "Mine", logoPath: null }));
    const other = use({ shortName: "Other", logoPath: null });
    expect((await get(mine, "icon-192.png")).status).toBe(404);
    expect((await get(appIconKey(other), "icon-9999.png")).status).toBe(404);
    expect((await get(appIconKey(other), "toString")).status).toBe(404);
    state.tenant = { ok: false, reason: "not_found" };
    expect((await get(mine, "icon-192.png")).status).toBe(404);
    expect(state.loads).toBe(0);
  });
});

describe("manifest and service worker addresses", () => {
  it("answer for an institute, and not elsewhere", async () => {
    const t = use({});
    const m = await manifest();
    expect(m.headers.get("content-type")).toBe("application/manifest+json");
    expect(((await m.json()) as { name: string }).name).toBe(t.name);
    const worker = await sw();
    expect(worker.headers.get("content-type")).toContain("text/javascript");
    expect(worker.headers.get("cache-control")).toBe("no-cache");
    for (const [reason, status] of [
      ["not_found", 404],
      ["unavailable", 503],
    ] as const) {
      state.tenant = { ok: false, reason };
      expect((await manifest()).status).toBe(status);
      expect((await sw()).status).toBe(status);
    }
  });
});
