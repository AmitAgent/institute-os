import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { classifyPath } from "@/modules/identity-access/routes";

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });

/** Modules a parent page may import: the access layer, session glue and pure formatting. */
const ALLOWED = new Set([
  "@/modules/parent-portal",
  "@/modules/identity-access/context",
  "@/modules/identity-access/navigation-access",
  "@/modules/tenancy/current",
  "@/modules/finance/format",
  "@/modules/finance/money",
  "@/modules/students/format",
]);

describe("parent portal boundaries (Phase 19A.2)", () => {
  const pages = files("src/app/(parent)").filter((f) => /\.tsx?$/.test(f));

  it("parent pages read student data only through the parent-portal module", () => {
    const offending: string[] = [];
    for (const file of pages) {
      for (const [, spec] of readFileSync(file, "utf8").matchAll(
        /from\s+"(@\/modules\/[^"]+)"/g,
      )) {
        if (!ALLOWED.has(spec!)) offending.push(`${file}: ${spec}`);
      }
      expect(readFileSync(file, "utf8")).not.toMatch(/@\/lib\/db\/schema/);
    }
    expect(offending).toEqual([]);
  });

  it("every parent page checks portal.parent.access itself", () => {
    for (const file of pages.filter((f) => f.endsWith("page.tsx"))) {
      expect(readFileSync(file, "utf8"), file).toMatch(
        /requirePermission\("portal\.parent\.access"\)/,
      );
    }
  });

  it("the access layer finds the guardian only from the session's membership and children only from verified links", () => {
    const source = readFileSync(
      "src/modules/parent-portal/children.ts",
      "utf8",
    );
    expect(source).toMatch(
      /eq\(schema\.guardians\.membershipId, context\.membershipId\)/,
    );
    expect(source).toMatch(/listStudentsGuardianMayAccess/);
    expect(source).not.toMatch(/guardianId: string[,)]/);
    expect(source).not.toMatch(/\.insert\(|\.update\(|\.delete\(|console\./);
  });

  it("/parent and everything under it is a protected page", () => {
    for (const p of [
      "/parent",
      "/parent/children/x",
      "//parent/",
      "/parent/fees",
    ]) {
      expect(classifyPath(p)).toBe("protected-page");
    }
  });
});
