import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Phase 47 rule (ADR-0055): the student portal is read-only and starts from the signed-in student. Its pages read
 * data only through `@/modules/student-portal`, and the module never touches fees or writes anything.
 */
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });

const ALLOWED = new Set([
  "@/modules/student-portal",
  "@/modules/identity-access/context",
  "@/modules/identity-access/navigation-access",
  "@/modules/tenancy/current",
  "@/modules/students/format",
  // Phase 62 practice actions: turning a practice error into a short code. No data access.
  "@/modules/education/practice-notices",
  // Phase 65 feedback actions: the same, for the impact pilot form. No data access.
  "@/modules/education/impact-notices",
  // Phase 91 (ADR-0100): the study assistant. It starts from `whoAmI`; its tools are checked below.
  "@/modules/assistant/role",
]);

describe("student portal boundaries (Phase 47)", () => {
  it("student pages read data only through the student-portal module", () => {
    const offending: string[] = [];
    for (const file of files("src/app/(student)").filter((f) =>
      /\.tsx?$/.test(f),
    )) {
      const source = readFileSync(file, "utf8");
      for (const [, spec] of source.matchAll(/from\s+"(@\/modules\/[^"]+)"/g))
        if (!ALLOWED.has(spec!)) offending.push(`${file}: ${spec}`);
      expect(source).not.toMatch(/@\/lib\/db\/schema/);
    }
    expect(offending).toEqual([]);
  });

  it("the study assistant's tools read data only through the student-portal module, for the student side only", () => {
    const tools = readFileSync(
      "src/modules/assistant/role/student-screens.ts",
      "utf8",
    );
    for (const [, spec] of tools.matchAll(/from\s+"(@\/[^"]+)"/g))
      expect(spec).toMatch(/^@\/modules\/student-portal\//);
    const entry = ["layout.tsx", "assistant-actions.ts"].map((f) =>
      readFileSync(`src/app/(student)/student/${f}`, "utf8"),
    );
    for (const source of entry) {
      expect(source).toContain('"student"');
      expect(source).not.toContain('"teacher"');
      expect(source).toContain('requirePermission("portal.student.access")');
    }
  });

  it("the student-portal module never reads fees and never writes", () => {
    for (const file of files("src/modules/student-portal")) {
      const source = readFileSync(file, "utf8");
      expect(source).not.toMatch(/modules\/finance|fee[A-Z_]|payments/);
      expect(source).not.toMatch(
        /\.insert\(|\.update\(|\.delete\(|writeAuditLog/,
      );
    }
  });

  it("practice entry points start from the signed-in student and the module writes only through education/practice", () => {
    const source = readFileSync(
      "src/modules/student-portal/practice.ts",
      "utf8",
    );
    const functions = source.split("export async function ").slice(1);
    expect(functions.length).toBeGreaterThanOrEqual(8);
    for (const fn of functions)
      expect(fn).toMatch(/await whoAmI\(db, context\)/);
    expect(source).toMatch(/from "@\/modules\/education\/practice"/);
  });

  it("every student-portal entry point starts from the signed-in student", () => {
    const source = readFileSync("src/modules/student-portal/portal.ts", "utf8");
    const functions = source.split("export async function ").slice(1);
    expect(functions.length).toBeGreaterThanOrEqual(5);
    for (const fn of functions)
      expect(fn).toMatch(/await whoAmI\(db, context\)/);
  });
});
