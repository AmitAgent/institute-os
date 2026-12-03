import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Enumeration guard (Phase 06 test plan): every route handler and server action must ask for access through
 * the helpers, so a new endpoint that forgets fails here instead of shipping open.
 */
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}
const posix = (p: string) => p.split("\\").join("/");

/** Handlers that are deliberately outside this rule, and why. */
const ROUTE_ALLOW_LIST: Record<string, string> = {
  "src/app/api/auth/[...all]/route.ts":
    "Better Auth endpoints: sign-in, sign-out and password reset. They are public by design and rate limited.",
};

const files = walk("src").map(posix);
const routeFiles = files.filter((f) => /^src\/app\/.*\/route\.tsx?$/.test(f));
const HANDLER =
  /export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/;

describe("route handlers", () => {
  it("finds the route handlers", () => {
    expect(routeFiles.length).toBeGreaterThanOrEqual(2);
  });

  it("keeps the allow-list honest", () => {
    for (const file of Object.keys(ROUTE_ALLOW_LIST)) {
      expect(existsSync(file)).toBe(true);
    }
  });

  it.each(routeFiles.filter((f) => !(f in ROUTE_ALLOW_LIST)))(
    "%s checks access in every exported handler",
    (file) => {
      const source = readFileSync(file, "utf8");
      const parts = source.split(/(?=export\s+(?:async\s+)?function\s)/);
      const handlers = parts.filter((p) => HANDLER.test(p));
      expect(handlers.length).toBeGreaterThan(0);
      for (const handler of handlers) {
        expect(handler).toMatch(/await requireApi(Permission|Member)\(/);
      }
    },
  );
});

describe("server actions", () => {
  const actionFiles = files.filter(
    (f) =>
      /\.tsx?$/.test(f) &&
      /^\s*["']use server["']/m.test(readFileSync(f, "utf8")),
  );

  it.each(actionFiles.length ? actionFiles : [null])(
    "%s starts every exported action with requirePermission",
    (file) => {
      if (!file) return; // none exist yet; the guard is ready for the first one
      const source = readFileSync(file, "utf8");
      const actions = source
        .split(/(?=export\s+async\s+function\s)/)
        .filter((p) => /^export\s+async\s+function\s/.test(p));
      for (const action of actions) {
        expect(action).toMatch(/await requirePermission\(/);
      }
    },
  );
});

describe("access changes", () => {
  it("are never imported from application code without the permission check", () => {
    const offenders = files.filter(
      (f) =>
        f.startsWith("src/app/") &&
        /\.tsx?$/.test(f) &&
        /membership-store/.test(readFileSync(f, "utf8")),
    );
    expect(offenders).toEqual([]);
  });

  it("only the checked service imports the unchecked store inside src", () => {
    const importers = files.filter(
      (f) =>
        /\.tsx?$/.test(f) &&
        /from\s+["'][^"']*membership-store["']/.test(readFileSync(f, "utf8")),
    );
    expect(importers.sort()).toEqual([
      "src/modules/identity-access/memberships.ts",
    ]);
  });
});
