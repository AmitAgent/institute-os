import { beforeEach, describe, expect, test, vi } from "vitest";
import { BETA, fakeRepository, record } from "./fixtures";

const headerValues = new Map<string, string>();

vi.mock("react", async (orig) => ({
  ...(await orig<typeof import("react")>()),
  cache: <T>(fn: T) => fn, // no per-request cache in unit tests
}));
vi.mock("next/headers", () => ({
  headers: async () => ({
    get: (name: string) => headerValues.get(name) ?? null,
  }),
  cookies: async () => ({ get: () => ({ value: BETA.tenant.slug }) }),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/lib/db", () => ({
  getDb: () => ({}),
  getControlDb: () => ({}),
  setRequestScopeResolver: () => {},
  withAllTenants: <T>(fn: () => Promise<T>) => fn(),
}));
vi.mock("@/lib/db/institutes", () => ({
  currentInstituteDatabase: () => null,
  findInstituteDatabase: async () => null,
  setInstituteDatabaseResolver: () => {},
}));
vi.mock("@/lib/env", () => ({
  getEnv: () => ({ APP_ENV: "production", DEFAULT_TENANT_SLUG: undefined }),
}));
vi.mock("@/modules/tenancy/repository", () => ({
  createDrizzleTenantRepository: () => fakeRepository([record(), BETA]),
}));

const { getCurrentTenantResult, requireTenant } =
  await import("@/modules/tenancy/current");

beforeEach(() => headerValues.clear());

describe("current tenant (server)", () => {
  test("derives the tenant from the Host header", async () => {
    headerValues.set("host", "alpha.example");
    const result = await getCurrentTenantResult();
    expect(result.ok && result.config.slug).toBe("alpha-institute");
  });

  test("ignores browser-controlled tenant hints (headers, cookies)", async () => {
    headerValues.set("host", "alpha.example");
    headerValues.set("x-tenant-id", BETA.tenant.id);
    headerValues.set("x-tenant-slug", "beta-institute");
    headerValues.set("x-forwarded-host", "beta.example");
    const result = await getCurrentTenantResult();
    expect(result.ok && result.config.slug).toBe("alpha-institute");
  });

  test("an unknown host is a plain 404, not another tenant", async () => {
    headerValues.set("host", "unknown.example");
    await expect(requireTenant()).rejects.toThrow("NEXT_NOT_FOUND");
  });

  test("a missing Host header is a plain 404", async () => {
    await expect(requireTenant()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
