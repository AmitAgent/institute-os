import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PERMISSIONS } from "@/modules/identity-access/permissions";
import {
  OWNER_ROLE_KEY,
  ROLE_TEMPLATES,
} from "@/modules/identity-access/role-templates";

const read = (p: string) => readFileSync(p, "utf8");
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

describe("fee permissions (Phase 15A.1)", () => {
  it("fees.configure exists and only the owner template has it", () => {
    expect(PERMISSIONS["fees.configure"]).toBeDefined();
    for (const template of ROLE_TEMPLATES) {
      expect(
        template.permissions.includes("fees.configure"),
        template.key,
      ).toBe(template.key === OWNER_ROLE_KEY);
    }
  });
});

describe("fee rules are data, not code", () => {
  it("no rupee amount or paise literal is hardcoded under src/", () => {
    const offenders = walk("src")
      .filter((f) => /\.(ts|tsx)$/.test(f))
      .filter((f) => !f.endsWith("modules/finance/money.ts"))
      .filter((f) => /₹\s?\d|amountPaise:\s*\d|Rs\.?\s?\d/.test(read(f)));
    expect(offenders).toEqual([]);
  });
  it("no code assumes monthly billing", () => {
    const offenders = walk("src")
      .filter((f) => /\.(ts|tsx)$/.test(f))
      .filter((f) => /intervalMonths:\s*1\b|=== ["']monthly["']/.test(read(f)));
    expect(offenders).toEqual([]);
  });
});

describe("finance services", () => {
  const source = read("src/modules/finance/configuration.ts");
  it("check permissions first, never take the institute from input, never delete, never log", () => {
    for (const name of [
      "createFeeHead",
      "renameFeeHead",
      "setHeadArchived",
      "createFeeStructure",
      "updateFeeStructure",
      "setStructureArchived",
    ]) {
      const body = source.slice(source.indexOf(`function ${name}`));
      expect(body.slice(0, 400), name).toMatch(
        /assertCan(AcrossAllBranches)?\(context, "fees\.configure"\)/,
      );
    }
    for (const name of [
      "listFeeHeads",
      "getFeeHead",
      "listFeeStructures",
      "getFeeStructure",
    ]) {
      const body = source.slice(source.indexOf(`function ${name}`));
      expect(body.slice(0, 400), name).toContain(
        'assertCan(context, "fees.read")',
      );
    }
    expect(source).not.toMatch(/input\.tenantId|data\.tenantId|data\.branchId/);
    expect(source).not.toMatch(/\.delete\(/);
    expect(source).not.toMatch(/console\.\w+\(/);
  });
});
