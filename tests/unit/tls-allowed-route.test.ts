// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const find = vi.hoisted(() => vi.fn());
vi.mock("@/lib/env", () => ({
  getEnv: () => ({
    DATABASE_MODE: "per_institute",
    SUPER_ADMIN_HOST: "admin.provider.in",
  }),
}));
vi.mock("@/lib/db", async () => ({
  schema: await import("@/lib/db/schema"),
  getControlDb: () => "control",
  getDb: vi.fn(),
  withAllTenants: vi.fn(),
}));
vi.mock("@/lib/db/institutes", () => ({
  findInstituteDatabase: find,
  listInstituteDatabases: vi.fn(),
}));

import { GET } from "@/app/api/tls/allowed/route";

const ask = async (domain: string, headers: Record<string, string> = {}) =>
  (
    await GET(
      new Request(
        `http://127.0.0.1:3000/api/tls/allowed?domain=${encodeURIComponent(domain)}`,
        { headers },
      ),
    )
  ).status;

beforeEach(() => {
  find.mockReset();
  find.mockImplementation(async (_db, lookup: { domain: string }) =>
    lookup.domain === "portal.sunrise.in" ? { slug: "sunrise" } : null,
  );
});

describe("GET /api/tls/allowed", () => {
  it("allows only an institute's exact domain", async () => {
    expect(await ask("portal.sunrise.in")).toBe(200);
    expect(await ask("PORTAL.sunrise.in")).toBe(200);
    for (const other of ["evil.example", "sunrise.in", "x.portal.sunrise.in"])
      expect(await ask(other), other).toBe(403);
  });

  it("refuses www., ports, the provider's own site and anything malformed without looking it up", async () => {
    for (const bad of [
      "",
      "www.portal.sunrise.in",
      "portal.sunrise.in:443",
      "portal.sunrise.in.",
      "a b",
      "../etc",
      "admin.provider.in",
    ])
      expect(await ask(bad), bad).toBe(403);
    expect(find).not.toHaveBeenCalled();
  });

  it("answers only a direct call, not one through the proxy", async () => {
    const from = (address: string) =>
      ask("portal.sunrise.in", { "x-forwarded-for": address });
    // Next.js adds the caller's own address to a direct call.
    expect(await from("127.0.0.1")).toBe(200);
    expect(await from("::ffff:127.0.0.1")).toBe(200);
    expect(await from("203.0.113.9")).toBe(404);
    expect(await from("127.0.0.1, 203.0.113.9")).toBe(404);
  });

  it("a database problem is not a yes", async () => {
    find.mockRejectedValue(new Error("down"));
    expect(await ask("portal.sunrise.in")).toBe(503);
  });
});
