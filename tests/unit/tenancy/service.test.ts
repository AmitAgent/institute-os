import { describe, expect, test } from "vitest";
import { createTenantService } from "@/modules/tenancy";
import { BETA, fakeRepository, record } from "./fixtures";

const ALPHA = record();
const ctx = { appEnv: "production" };

describe("tenant configuration service", () => {
  test("loads configuration for a known host", async () => {
    const service = createTenantService(fakeRepository([ALPHA, BETA]), ctx);
    const result = await service.getByHost("www.alpha.example");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.name).toBe("Alpha Test Institute");
    expect(result.config.branding.primaryColor).toBe("#112233");
    expect(result.config.settings.timezone).toBe("Asia/Kolkata");
  });

  test("a second tenant returns different branding, never the first tenant's", async () => {
    const service = createTenantService(fakeRepository([ALPHA, BETA]), ctx);
    const a = await service.getByHost("alpha.example");
    const b = await service.getByHost("beta.example");
    if (!a.ok || !b.ok) throw new Error("expected both tenants to resolve");
    expect(b.config.name).toBe("Beta Test Institute");
    expect(b.config.branding).not.toEqual(a.config.branding);
    expect(b.config.branding.logoPath).toBe("/tenants/beta/logo.png");
    expect(b.config.id).not.toBe(a.config.id);
  });

  test("unknown or malformed hosts are not_found and never fall back to another tenant", async () => {
    const service = createTenantService(fakeRepository([ALPHA, BETA]), ctx);
    for (const host of ["nobody.example", "", null, "alpha.example@evil.com"]) {
      expect(await service.getByHost(host)).toEqual({
        ok: false,
        reason: "not_found",
      });
    }
  });

  test("suspended and archived tenants are inactive", async () => {
    const suspended = record({ tenant: { status: "suspended" } });
    const archived = record({ tenant: { archivedAt: new Date() } });
    for (const r of [suspended, archived]) {
      const service = createTenantService(fakeRepository([r]), ctx);
      expect(await service.getByHost("alpha.example")).toEqual({
        ok: false,
        reason: "inactive",
      });
    }
  });

  test("missing settings or branding is misconfigured", async () => {
    for (const r of [record({ settings: null }), record({ branding: null })]) {
      const service = createTenantService(fakeRepository([r]), ctx);
      expect(await service.getByHost("alpha.example")).toEqual({
        ok: false,
        reason: "misconfigured",
      });
    }
  });

  test("values that could break out into CSS or HTML are rejected", async () => {
    const bad = [
      { primaryColor: "red; background:url(//evil)" },
      { accentColor: "#12" },
      { logoPath: "https://evil.example/x.png" },
      { logoPath: "//evil.example/x.png" },
    ];
    for (const patch of bad) {
      const r = record({
        branding: { ...record().branding!, ...patch },
      });
      const service = createTenantService(fakeRepository([r]), ctx);
      expect(await service.getByHost("alpha.example")).toEqual({
        ok: false,
        reason: "misconfigured",
      });
    }
  });

  test("a repository failure is unavailable and leaks nothing", async () => {
    const service = createTenantService(
      {
        findByDomain: async () => {
          throw new Error("password=secret connection refused");
        },
        findBySlug: async () => {
          throw new Error("boom");
        },
      },
      ctx,
    );
    const result = await service.getByHost("alpha.example");
    expect(result).toEqual({ ok: false, reason: "unavailable" });
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  test("local development: localhost serves the default tenant slug", async () => {
    const service = createTenantService(fakeRepository([ALPHA, BETA]), {
      appEnv: "local",
      defaultTenantSlug: "beta-institute",
    });
    const result = await service.getByHost("localhost:3000");
    expect(result.ok && result.config.slug).toBe("beta-institute");
  });

  test("blank optional text is normalised to null", async () => {
    const r = record({
      settings: { ...record().settings!, contactPhone: "   ", city: " Hansi " },
    });
    const result = await createTenantService(
      fakeRepository([r]),
      ctx,
    ).getByHost("alpha.example");
    if (!result.ok) throw new Error("expected ok");
    expect(result.config.settings.contactPhone).toBeNull();
    expect(result.config.settings.city).toBe("Hansi");
  });
});
