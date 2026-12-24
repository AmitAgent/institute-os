import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ROLE_TEMPLATES } from "@/modules/identity-access/role-templates";

/** Source-level guards for Phase 12 (ADR-0011): the rules that are easy to break later without noticing. */
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
const posix = (p: string) => p.split("\\").join("/");
const read = (p: string) => readFileSync(p, "utf8");
const moduleFiles = walk("src/modules/academics-school").map(posix);
const services = [
  "years.ts",
  "classes.ts",
  "sections.ts",
  "subjects.ts",
  "placements.ts",
  "promotion.ts",
  "options.ts",
];

describe("structure is data, not code", () => {
  it("no class list, section list or subject list is hardcoded under src/", () => {
    // Classes 1-10 and sections A-C live only in scripts/lib/dev-tenant.ts (seed data).
    const offenders = walk("src")
      .filter((f) => /\.(ts|tsx)$/.test(f))
      .filter((f) =>
        /["'`]Class \d+|["'`]Grade \d+|\bsections?: \[\s*["']A["']/.test(
          read(f),
        ),
      )
      .map(posix);
    expect(offenders).toEqual([]);
  });
  it("the seed file is where the pilot structure lives", () => {
    const seed = read("scripts/lib/dev-tenant.ts");
    expect(seed).toMatch(/DEV_ACADEMICS/);
    expect(seed).toMatch(/Class \$\{/);
  });
});

describe("tenant and branch safety", () => {
  it("services never accept the institute from their input", () => {
    for (const file of services) {
      const source = read(`src/modules/academics-school/${file}`);
      expect(source, file).not.toMatch(/input\.tenantId|data\.tenantId/);
      expect(source, file).toMatch(/context\.tenantId/);
    }
  });
  it("every service function checks a permission first", () => {
    for (const file of services) {
      const source = read(`src/modules/academics-school/${file}`);
      const exported = [...source.matchAll(/export async function (\w+)/g)].map(
        (m) => m[1]!,
      );
      expect(exported.length, file).toBeGreaterThan(0);
      for (const name of exported) {
        const body = source.slice(
          source.indexOf(`export async function ${name}`),
        );
        const head = body.slice(0, 700);
        expect(head, `${file}:${name}`).toMatch(
          /assertCan(AcrossAllBranches)?\(/,
        );
      }
    }
  });
  it("nothing in the module logs", () => {
    const calls = moduleFiles
      .map(read)
      .join("\n")
      .match(/console\.\w+\(/g);
    expect(calls).toBeNull();
  });
});

describe("rows are archived, never deleted", () => {
  it("no service deletes", () => {
    for (const file of services) {
      expect(read(`src/modules/academics-school/${file}`), file).not.toMatch(
        /\.delete\(/,
      );
    }
  });
});

describe("permissions in the role templates", () => {
  const by = (key: string) =>
    ROLE_TEMPLATES.find((t) => t.key === key)!.permissions;
  it("only the owner and principal change the structure", () => {
    for (const template of ROLE_TEMPLATES) {
      const canManage = template.permissions.includes("academics.manage");
      expect(canManage, template.key).toBe(
        template.key === "owner" || template.key === "principal",
      );
    }
  });
  it("staff who place or teach students can read it, parents and students cannot", () => {
    for (const key of [
      "admission_assistant",
      "branch_coordinator",
      "teacher",
    ]) {
      expect(by(key), key).toContain("academics.read");
    }
    for (const key of ["parent", "student", "accountant"]) {
      expect(by(key), key).not.toContain("academics.read");
    }
  });
});
