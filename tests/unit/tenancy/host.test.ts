import { describe, expect, test } from "vitest";
import { normalizeHost, planTenantLookup } from "@/modules/tenancy";
import { isSuperAdminHost } from "@/modules/tenancy/host";

describe("normalizeHost", () => {
  test.each([
    ["Example.COM", "example.com"],
    ["www.example.com", "example.com"],
    ["example.com:3000", "example.com"],
    ["example.com.", "example.com"],
    ["WWW.Example.com:443", "example.com"],
    ["localhost:3000", "localhost"],
    ["[::1]:3000", "::1"],
  ])("%s -> %s", (input, expected) => {
    expect(normalizeHost(input)).toBe(expected);
  });

  test.each([
    null,
    undefined,
    "",
    "   ",
    "user@example.com",
    "example.com/path",
    "exa mple.com",
    "example.com:abc",
    "-bad.example.com",
    "evil.com:80@good.com",
    "[2001:db8::1]",
    "a".repeat(300),
  ])("rejects %s", (input) => {
    expect(normalizeHost(input as string | null | undefined)).toBeNull();
  });
});

describe("planTenantLookup", () => {
  const dev = { appEnv: "local", defaultTenantSlug: "amit-coaching-hansi" };

  test("normal hosts are looked up by domain in every environment", () => {
    for (const appEnv of ["local", "test", "staging", "production"]) {
      expect(planTenantLookup("www.Alpha.example:8080", { appEnv })).toEqual({
        by: "domain",
        domain: "alpha.example",
      });
    }
  });

  test("localhost uses the default tenant slug in local development", () => {
    for (const host of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000"]) {
      expect(planTenantLookup(host, dev)).toEqual({
        by: "slug",
        slug: "amit-coaching-hansi",
      });
    }
  });

  test("localhost without a default slug resolves to nothing", () => {
    expect(planTenantLookup("localhost:3000", { appEnv: "local" })).toBeNull();
  });

  test("<slug>.localhost selects that slug in local development only", () => {
    expect(planTenantLookup("beta-institute.localhost:3000", dev)).toEqual({
      by: "slug",
      slug: "beta-institute",
    });
    expect(
      planTenantLookup("beta-institute.localhost", { appEnv: "production" }),
    ).toEqual({ by: "domain", domain: "beta-institute.localhost" });
  });

  test("production never uses the default slug, even if one is passed in", () => {
    expect(
      planTenantLookup("localhost:3000", {
        appEnv: "production",
        defaultTenantSlug: "amit-coaching-hansi",
      }),
    ).toEqual({ by: "domain", domain: "localhost" });
  });

  test("invalid hosts resolve to nothing", () => {
    expect(planTenantLookup("evil.com:80@good.com", dev)).toBeNull();
    expect(planTenantLookup(null, dev)).toBeNull();
  });

  test("the super admin host is never an institute's, in any environment", () => {
    for (const appEnv of ["local", "production"])
      for (const host of [
        "super.localhost",
        "Super.Localhost:3000",
        "www.super.localhost",
      ])
        expect(
          planTenantLookup(host, { appEnv, superAdminHost: "super.localhost" }),
        ).toBeNull();
    expect(isSuperAdminHost("super.localhost", undefined)).toBe(false);
    expect(isSuperAdminHost(null, undefined)).toBe(false);
    expect(isSuperAdminHost("a.super.localhost", "super.localhost")).toBe(
      false,
    );
  });
});
