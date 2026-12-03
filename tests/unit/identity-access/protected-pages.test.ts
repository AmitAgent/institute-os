import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Regression guard: layouts do not re-run on client-side navigation, so every page and layout under the
 * portal route groups must check access itself (session + institute membership + permission). A new page
 * that forgets fails here. Phase 06 replaced requireSession() with requirePermission() / requireMember().
 */
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const portals = ["(admin)", "(parent)", "(student)"];

describe("portal pages check access", () => {
  const files = portals
    .flatMap((group) => walk(join("src/app", group)))
    .filter((file) => /\/(page|layout)\.tsx$/.test(file));

  it("finds the portal pages and layouts", () => {
    expect(files.length).toBeGreaterThanOrEqual(9);
  });

  it.each(files)("%s calls requirePermission()", (file) => {
    const source = readFileSync(file, "utf8");
    expect(source).toMatch(/await require(Permission|Member)\(/);
    expect(source).not.toMatch(/await requireSession\(/);
  });
});
