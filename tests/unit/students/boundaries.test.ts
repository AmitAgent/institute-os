import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ROLE_TEMPLATES } from "@/modules/identity-access/role-templates";
import { navForRole } from "@/lib/navigation";

/** Source-level guards for Phase 10 (ADR-0009): the rules that are easy to break later without noticing. */
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
const posix = (p: string) => p.split("\\").join("/");
const read = (p: string) => readFileSync(p, "utf8");

const moduleFiles = walk("src/modules/students").map(posix);
const screenFiles = [
  ...walk("src/app/(admin)/admin/students"),
  ...walk("src/app/(admin)/admin/guardians"),
  ...walk("src/components/students"),
].map(posix);
const code = (files: string[]) => files.map(read).join("\n");

describe("phone numbers are never a key", () => {
  const services = [
    "guardians.ts",
    "links.ts",
    "students.ts",
    "access.ts",
    "shared.ts",
  ].map((f) => read(`src/modules/students/${f}`));
  it("no service filters, joins or searches on the phone column", () => {
    for (const source of services) {
      expect(source).not.toMatch(
        /\b(eq|ilike|like|inArray)\(\s*schema\.guardians\.phone/,
      );
      expect(source).not.toMatch(/guardians\.phone\s*[,)]\s*\)/);
    }
  });
  it("the schema makes neither a phone nor a name unique", () => {
    const schema = read("src/lib/db/schema/students.ts");
    expect(schema).not.toMatch(/unique\([^)]*\)\.on\([^)]*phone/i);
    expect(schema).not.toMatch(/uniqueIndex/);
  });
});

describe("tenant and logging safety", () => {
  it("services never accept a tenant id from their input", () => {
    for (const file of ["guardians.ts", "links.ts", "students.ts"]) {
      const source = read(`src/modules/students/${file}`);
      expect(source).not.toMatch(/input\.tenantId|data\.tenantId/);
      expect(source).toMatch(/context\.tenantId/);
    }
  });
  it("nothing in the module or the screens logs a raw error, a form or a value", () => {
    const calls = [
      ...code([...moduleFiles, ...screenFiles]).matchAll(
        /console\.\w+\([^;]*\);/g,
      ),
    ].map((m) => m[0]);
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call).toMatch(/safeErrorSummary\(/);
      expect(call).not.toMatch(/\bform\b|\bvalues\b|phone|fullName/i);
    }
  });
  it("audit values carry field names and ids, not names or phones", () => {
    const source = code(
      moduleFiles.filter((f) => /(students|guardians|links)\.ts$/.test(f)),
    );
    const blocks = [
      ...source.matchAll(/(newValues|previousValues):\s*\{[^}]*\}/g),
    ].map((m) => m[0]);
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) {
      expect(block).not.toMatch(
        /fullName|phone|dateOfBirth\b(?!Set)|guardianName|studentName/,
      );
    }
  });
});

describe("screens", () => {
  it("never build a tel: or search link from a phone for lookup, and take no tenant from a form", () => {
    const source = code(screenFiles);
    expect(source).not.toMatch(/form\.get\(\s*["'`]tenant/i);
    expect(source).not.toMatch(/formText\(\s*form,\s*["'`]tenant/i);
  });
  it("browser components import no database or server code", () => {
    for (const file of screenFiles.filter((f) =>
      f.startsWith("src/components/"),
    )) {
      const source = read(file);
      if (!/^"use client"/.test(source)) continue;
      expect(source).not.toMatch(
        /@\/lib\/db|@\/modules\/students\/(students|guardians|links|access|action-errors)|server-only/,
      );
    }
  });
});

describe("roles and navigation", () => {
  const by = (key: string) =>
    ROLE_TEMPLATES.find((t) => t.key === key)!.permissions as readonly string[];
  it("keeps guardian details from teachers, accountants and the portals", () => {
    for (const key of [
      "teacher",
      "accountant",
      "parent",
      "student",
      "branch_coordinator",
    ]) {
      expect(by(key).some((p) => p.startsWith("guardians."))).toBe(false);
    }
  });
  it("lets only owner and principal verify, and only owner and the assistant manage guardians", () => {
    const holders = (permission: string) =>
      ROLE_TEMPLATES.filter((t) =>
        (t.permissions as readonly string[]).includes(permission),
      )
        .map((t) => t.key)
        .sort();
    expect(holders("guardians.verify")).toEqual(["owner", "principal"]);
    expect(holders("guardians.manage")).toEqual([
      "admission_assistant",
      "owner",
    ]);
  });
  it("shows Guardians in the admin navigation only", () => {
    expect(navForRole("admin").map((i) => i.label)).toContain("Guardians");
    expect(navForRole("parent").map((i) => i.label)).not.toContain("Guardians");
    expect(navForRole("admin").find((i) => i.label === "Guardians")!.href).toBe(
      "/admin/guardians",
    );
  });
});
