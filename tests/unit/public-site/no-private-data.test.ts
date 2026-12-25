import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Phase 08 rule (ADR-0007): the public website never reads private records. These files serve anyone on the
 * internet, so they may not import sign-in, access, audit or the student/fee/staff side of the system, and the
 * public query file may touch only the tables that hold public content.
 */
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

const PUBLIC_FILES = [
  "src/modules/public-site/public-queries.ts",
  "src/modules/public-site/current.ts",
  "src/modules/public-site/types.ts",
  ...walk("src/components/public").filter(
    (f) => !f.endsWith("admin-forms.tsx"),
  ),
  "src/components/shared/public-home.tsx",
  "src/app/(public)/page.tsx",
  ...["about", "programs", "branches", "contact", "announcements"].flatMap(
    (dir) => walk(join("src/app/(public)", dir)),
  ),
];

const FORBIDDEN_IMPORTS = [
  "@/modules/identity-access",
  "@/modules/audit",
  "@/lib/auth",
  "better-auth",
  "@/modules/organisation",
];

describe("public website files", () => {
  it("found the files it is meant to check", () => {
    expect(PUBLIC_FILES.length).toBeGreaterThan(8);
  });

  for (const file of PUBLIC_FILES) {
    it(`${file} imports nothing private`, () => {
      const source = readFileSync(file, "utf8");
      for (const forbidden of FORBIDDEN_IMPORTS) {
        expect(source).not.toContain(`"${forbidden}`);
      }
      // The admin side of the module (it imports access and audit) must not be reachable from a public page.
      expect(source).not.toMatch(/from "@\/modules\/public-site"/);
      expect(source).not.toMatch(/public-site\/admin/);
    });
  }

  it("the public query file reads only public-content tables", () => {
    const source = readFileSync(
      "src/modules/public-site/public-queries.ts",
      "utf8",
    );
    const tables = new Set(
      [...source.matchAll(/schema\.([A-Za-z]+)\./g)].map((m) => m[1]),
    );
    expect([...tables].sort()).toEqual([
      "branchPrograms",
      "branches",
      "programs",
      "publicAnnouncements",
      "tenantSettings",
      "websitePhotos",
    ]);
  });

  it("the public query file never selects a database id column into its result", () => {
    const source = readFileSync("src/modules/public-site/types.ts", "utf8");
    expect(source).not.toMatch(/\bid\s*:/);
  });
});
