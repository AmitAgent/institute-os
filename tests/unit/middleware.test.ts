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
