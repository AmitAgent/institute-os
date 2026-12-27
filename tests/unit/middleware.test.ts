import { readdirSync, readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { middleware } from "@/middleware";

afterEach(() => vi.unstubAllEnvs());

const req = (path: string, cookie?: string) =>
  new NextRequest(`http://localhost:3000${path}`, {
    headers: cookie ? { cookie } : {},
  });

describe("dev pages", () => {
  it("return 404 in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(middleware(req("/dev/components")).status).toBe(404);
  });

  it("are allowed outside production", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(middleware(req("/dev/components")).status).toBe(200);
  });

  // Phase 100: a server started in development mode by mistake must not show them either.
  it.each(["staging", "production", "Local", "live", ""])(
    "return 404 when APP_ENV is %j, even in development mode",
    (appEnv) => {
      vi.stubEnv("NODE_ENV", "development");
      vi.stubEnv("APP_ENV", appEnv);
      for (const path of ["/dev", "/dev/components", "/dev/picture-practice"])
        expect(middleware(req(path)).status).toBe(404);
    },
  );

  it.each(["local", "test"])("open when APP_ENV is %s", (appEnv) => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("APP_ENV", appEnv);
    expect(middleware(req("/dev/components")).status).toBe(200);
  });

  it("return 404 in a production build with APP_ENV local", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_ENV", "local");
    expect(middleware(req("/dev/components")).status).toBe(404);
  });

  it("every page under src/app/dev checks for itself too", () => {
    const pages = readdirSync("src/app/dev", { recursive: true })
      .map(String)
      .filter((f) => /(^|\/)(page|route)\.tsx?$/.test(f));
    expect(pages.length).toBeGreaterThan(0);
    for (const f of pages)
      expect(readFileSync(`src/app/dev/${f}`, "utf8")).toContain(
        "if (!devPagesAllowed()) notFound();",
      );
  });
});

describe("anonymous visitors", () => {
  it.each(["/admin", "/admin/fees", "/parent", "/student/homework", "//admin"])(
    "are redirected from %s to the sign-in page",
    (path) => {
      const res = middleware(req(path));
      expect(res.status).toBe(307);
      const location = new URL(res.headers.get("location")!);
      expect(location.pathname).toBe("/sign-in");
      expect(location.searchParams.get("next")).toBe(
        path.replace(/^\/\//, "/"),
      );
    },
  );

  it("keeps the query string in the return path", () => {
    const location = new URL(
      middleware(req("/admin/fees?month=4")).headers.get("location")!,
    );
    expect(location.searchParams.get("next")).toBe("/admin/fees?month=4");
  });

  it.each(["/api/session", "/api/students", "/api", "/api/anything/else"])(
    "get 401 JSON from private endpoint %s",
    async (path) => {
      const res = middleware(req(path));
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toEqual({ error: "unauthenticated" });
    },
  );

  it("may reach the auth endpoints", () => {
    const res = middleware(req("/api/auth/sign-in/email"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("requests carrying a session cookie", () => {
  it.each([
    "better-auth.session_token=abc.def",
    "__Secure-better-auth.session_token=abc.def",
  ])("pass the edge check (%s)", (cookie) => {
    expect(
      middleware(req("/admin", cookie)).headers.get("x-middleware-next"),
    ).toBe("1");
    expect(middleware(req("/api/session", cookie)).status).toBe(200);
  });
});
