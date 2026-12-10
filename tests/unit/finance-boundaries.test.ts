import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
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

describe("fee configuration actions (Phase 15A.2)", () => {
  const source = read("src/app/(admin)/admin/fees/actions.ts");
  const names = [...source.matchAll(/export async function (\w+)/g)].map(
    (m) => m[1]!,
  );
  it("are eight thin actions, all behind fees.configure", () => {
    expect(names).toHaveLength(8);
    expect(source.startsWith('"use server"')).toBe(true);
    for (const name of names) {
      const body = source.slice(source.indexOf(`function ${name}`));
      const first = body.indexOf("requirePermission(");
      expect(body.slice(0, first), name).not.toMatch(/formText|form\.get/);
      expect(body.slice(first, first + 45), name).toContain('"fees.configure"');
    }
  });
  it("never take the institute, the branch or an amount in paise from the form, and never log", () => {
    expect(source).not.toMatch(
      /["'](tenantId|branchId|amountPaise|userId)["']/,
    );
    expect(source).not.toMatch(/console\.\w+\(/);
    expect(source.match(/feesFailureState\(error, form\)/g)).toHaveLength(8);
  });
  it("pages that change fees ask for fees.configure; pages that show them ask for fees.read", () => {
    expect(
      read("src/app/(admin)/admin/fees/structures/new/page.tsx"),
    ).toContain('requirePermission("fees.configure")');
    for (const page of [
      "src/app/(admin)/admin/fees/page.tsx",
      "src/app/(admin)/admin/fees/heads/[headId]/page.tsx",
      "src/app/(admin)/admin/fees/structures/[structureId]/page.tsx",
    ]) {
      expect(read(page), page).toContain('requirePermission("fees.read")');
    }
  });
});

describe("fee failure messages", () => {
  it("shows known problems with their own message and points at the field, and hides the unexpected", async () => {
    const errors = await import("@/modules/finance/errors");
    const { feesFailureState } =
      await import("@/app/(admin)/admin/fees/failure");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(feesFailureState(new errors.DuplicateFeeHeadError())).toMatchObject({
      fieldErrors: { name: expect.any(String) },
    });
    expect(
      feesFailureState(new errors.FeeTargetMismatchError("classId")),
    ).toMatchObject({ fieldErrors: { classId: expect.any(String) } });
    expect(
      feesFailureState(new errors.FeePairUnavailableError()),
    ).toMatchObject({
      fieldErrors: { branchProgramId: expect.any(String) },
    });
    for (const error of [
      new errors.DuplicateFeeStructureError(),
      new errors.FinanceArchivedError("fee structure"),
      new errors.FinanceNotFoundError("fee head"),
    ]) {
      expect(feesFailureState(error)).toMatchObject({ message: error.message });
    }
    expect(spy).not.toHaveBeenCalled();
    const state = feesFailureState(new Error("insert ... values (150000)"));
    expect(state).toMatchObject({
      message: "Something went wrong. Please try again.",
    });
    expect(JSON.stringify(spy.mock.calls)).not.toContain("150000");
    spy.mockRestore();
  });
});

describe("demo fee seed (Phase 15A.2)", () => {
  it("marks every demo head and structure as demo", async () => {
    const { DEV_FEES } = await import("../../scripts/lib/dev-tenant");
    for (const name of DEV_FEES.heads) expect(name).toMatch(/\(demo\)/);
    for (const row of [
      ...DEV_FEES.structures.school,
      ...DEV_FEES.structures.coaching,
    ]) {
      expect(row.name).toMatch(/demo/);
      expect(Number.isSafeInteger(row.amountPaise)).toBe(true);
    }
  });
});

describe("fee accounts (Phase 15B)", () => {
  it("the only enrollment insert opens the fee account in the same transaction", () => {
    const source = read("src/modules/students/enrollments.ts");
    const body = source.slice(
      source.indexOf("export async function insertActiveEnrollment"),
    );
    const end = body.indexOf("\n}\n");
    expect(body.slice(0, end)).toMatch(/await openFeeAccount\(tx, context,/);
    const inserts = walk("src").filter((f) =>
      /\.insert\((e|schema\.studentEnrollments|studentEnrollments)\)/.test(
        read(f),
      ),
    );
    expect(inserts).toEqual(["src/modules/students/enrollments.ts"]);
  });
  it("accounts are read with fees.read and repaired with fees.manage, never changed or logged", () => {
    const source = read("src/modules/finance/accounts.ts");
    expect(source).toMatch(
      /listFeeAccountsForStudent[\s\S]{0,200}assertCan\(context, "fees\.read"\)/,
    );
    expect(source).toMatch(
      /ensureFeeAccount[\s\S]{0,200}assertCan\(context, "fees\.manage"\)/,
    );
    expect(source).not.toMatch(/\.update\(|\.delete\(|console\.\w+\(/);
  });
});

describe("invoices (Phase 16A)", () => {
  const source = read("src/modules/finance/invoices.ts");
  it("generating needs fees.manage and locks the account; reading needs fees.read", () => {
    const generate = source.slice(
      source.indexOf("export async function generateFeeInvoice"),
    );
    expect(generate.slice(0, 300)).toContain(
      'assertCan(context, "fees.manage")',
    );
    expect(generate).toMatch(/\.for\("update", \{ of: fa \}\)/);
    for (const name of [
      "getFeeInvoice",
      "listFeeInvoicesForAccount",
      "getFeeAccountBalance",
    ]) {
      const body = source.slice(
        source.indexOf(`export async function ${name}`),
      );
      expect(body.slice(0, 300), name).toContain(
        'assertCan(context, "fees.read")',
      );
    }
  });
  it("never updates, deletes, logs, stores a total or uses floating-point money", () => {
    expect(source).not.toMatch(/\.update\(|\.delete\(|console\.\w+\(/);
    expect(source).not.toMatch(/parseFloat|toFixed|Math\.round/);
    expect(source).not.toMatch(/totalPaise:\s*sql/);
  });
});
