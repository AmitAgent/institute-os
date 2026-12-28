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
      // The Institute OS maintenance charge (ADR-0062) is the provider's fixed price to the institute, not one of the
      // institute's fee rules, so it is the one amount allowed in code.
      .filter((f) => !/maintenance/.test(f))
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
    const many = source.slice(
      source.indexOf("export async function insertActiveEnrollments"),
    );
    expect(many.slice(0, many.indexOf("\n}\n"))).toMatch(
      /await openFeeAccounts\(tx, context, rows\)/,
    );
    const inserts = walk("src").filter((f) =>
      /\.insert\((e|schema\.studentEnrollments|studentEnrollments)\)/.test(
        read(f),
      ),
    );
    expect(inserts).toEqual(["src/modules/students/enrollments.ts"]);
    // Nor may a script write enrollments itself: 50 students once had no fee account, and so no bill (Phase 110).
    const byHand = [...walk("src"), ...walk("scripts")].filter((f) =>
      /insert\s+into\s+"?student_enrollments/i.test(read(f)),
    );
    expect(byHand).toEqual([]);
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
    // The account is locked before anything is worked out for it (Phase 110: the rules live in billing.ts).
    expect(generate).toMatch(
      /\.from\(fa\)[\s\S]{0,120}\.for\("update"\);[\s\S]{0,300}planBills\(tx, tenantId, period, \[account\.id\], \{\s*timezone,\s*lock: true/,
    );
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

describe("billing a whole month (Phase 110)", () => {
  const core = read("src/modules/finance/billing.ts");
  const bills = read("src/modules/finance/bills.ts");
  it("one set of rules writes every bill, without changing one or using floating-point money", () => {
    expect(core).not.toMatch(/\.update\(|\.delete\(|console\.\w+\(/);
    expect(core + bills).not.toMatch(/parseFloat|toFixed|Math\.round/);
    expect(bills).not.toMatch(/insert\(schema\.feeInvoices|\.delete\(/);
  });
  it("checks permission first", () => {
    for (const [name, check] of [
      ["previewMonth", 'assertCan(context, "fees.read")'],
      ["generateBills", 'assertCan(context, "fees.manage")'],
      [
        "saveBillingAutomation",
        'assertCanAcrossAllBranches(context, "fees.configure")',
      ],
    ] as const) {
      const at = bills.indexOf(`export async function ${name}`);
      expect(at, name).toBeGreaterThan(-1);
      expect(bills.slice(at, at + 400), name).toContain(check);
    }
  });
});

describe("invoice cancellation and screens (Phase 16B)", () => {
  const source = read("src/modules/finance/invoices.ts");
  const actions = read("src/app/(admin)/admin/fees/invoice-actions.ts");
  const names = [...actions.matchAll(/export async function (\w+)/g)].map(
    (m) => m[1]!,
  );
  it("cancelling needs fees.manage, locks the invoice and adds a row instead of changing one", () => {
    const body = source.slice(
      source.indexOf("export async function cancelFeeInvoice"),
    );
    expect(body.slice(0, 300)).toContain('assertCan(context, "fees.manage")');
    expect(body.slice(0, 1500)).toMatch(/\.for\("update"\)/);
    expect(body.slice(0, 2500)).toContain(".insert(cancellations)");
    expect(source).not.toMatch(/\.update\(|\.delete\(/);
    expect(
      source.slice(source.indexOf("export async function listFeeInvoices(")),
    ).toMatch(/^[\s\S]{0,300}assertCan\(context, "fees\.read"\)/);
  });
  it("are two thin actions behind fees.manage that never take the institute, branch or an amount from the form", () => {
    expect(names).toEqual(["generateInvoiceAction", "cancelInvoiceAction"]);
    expect(actions.startsWith('"use server"')).toBe(true);
    for (const name of names) {
      const body = actions.slice(actions.indexOf(`function ${name}`));
      const first = body.indexOf("requirePermission(");
      expect(body.slice(0, first), name).not.toMatch(/formText|form\.get/);
      expect(body.slice(first, first + 45), name).toContain('"fees.manage"');
    }
    expect(actions).not.toMatch(
      /["'](tenantId|branchId|amountPaise|userId)["']/,
    );
    expect(actions).not.toMatch(/console\.\w+\(/);
    expect(actions.match(/feesFailureState\(error, form\)/g)).toHaveLength(2);
  });
  it("invoice and account pages ask for fees.read and show changes only with fees.manage", () => {
    for (const page of [
      "src/app/(admin)/admin/fees/invoices/page.tsx",
      "src/app/(admin)/admin/fees/invoices/[invoiceId]/page.tsx",
      "src/app/(admin)/admin/fees/accounts/[accountId]/page.tsx",
    ]) {
      const text = read(page);
      expect(text, page).toContain('requirePermission("fees.read")');
    }
    expect(
      read("src/app/(admin)/admin/fees/invoices/[invoiceId]/page.tsx"),
    ).toMatch(/canManage && invoice\.status !== "cancelled"/);
    expect(
      read("src/app/(admin)/admin/fees/accounts/[accountId]/page.tsx"),
    ).toContain('can(access, "fees.manage")');
  });
  it("shows invoice problems with their own message, the month error beside the month", async () => {
    const errors = await import("@/modules/finance/errors");
    const { feesFailureState } =
      await import("@/app/(admin)/admin/fees/failure");
    expect(
      feesFailureState(new errors.FeePeriodInvalidError("too_far_ahead")),
    ).toMatchObject({ fieldErrors: { period: expect.any(String) } });
    for (const error of [
      new errors.FeeAccountInactiveError(),
      new errors.FeeStructureConflictError("Tuition"),
      new errors.FinanceNotFoundError("invoice"),
    ]) {
      expect(feesFailureState(error)).toMatchObject({ message: error.message });
    }
  });
  it("formats months and days without a time zone shift", async () => {
    const { formatPeriod, formatDay, invoiceStatus } =
      await import("@/modules/finance");
    expect(formatPeriod("2026-05")).toBe("May 2026");
    expect(formatDay("2026-05-01")).toMatch(/1 May 2026/);
    expect(invoiceStatus(true, 100, 0)).toBe("cancelled");
    expect(invoiceStatus(false, 100, 0)).toBe("unpaid");
    expect(invoiceStatus(false, 100, 40)).toBe("partly_paid");
    expect(invoiceStatus(false, 100, 100)).toBe("paid");
  });
});

describe("payments (Phase 17A.1)", () => {
  const source = read("src/modules/finance/payments.ts");
  it("fees.collect exists and only the owner and accountant templates have it", () => {
    expect(PERMISSIONS["fees.collect"]).toBeDefined();
    for (const template of ROLE_TEMPLATES) {
      expect(template.permissions.includes("fees.collect"), template.key).toBe(
        ["owner", "accountant"].includes(template.key),
      );
    }
  });
  it("recording needs fees.collect, is idempotent on the key, and never updates, deletes, logs or uses floats", () => {
    const body = source.slice(
      source.indexOf("export async function recordPayment"),
    );
    expect(body.slice(0, 420)).toContain('assertCan(context, "fees.collect")');
    expect(body).toMatch(
      /onConflictDoNothing\(\{ target: \[pay\.tenantId, pay\.idempotencyKey\] \}\)/,
    );
    expect(source).not.toMatch(/\.update\(|\.delete\(|console\.\w+\(/);
    expect(source).not.toMatch(/parseFloat|toFixed|Math\.round/);
    expect(source).not.toMatch(/input\.tenantId|data\.tenantId|data\.branchId/);
    for (const name of ["getPaymentRecord", "listPaymentRecords"]) {
      const read_ = source.slice(
        source.indexOf(`export async function ${name}`),
      );
      expect(read_.slice(0, 300), name).toContain(
        'assertCan(context, "fees.read")',
      );
    }
  });
});

describe("allocations (Phase 17A.2)", () => {
  const source = read("src/modules/finance/allocations.ts");
  it("need fees.collect and lock the payment before the invoices, invoices in id order", () => {
    for (const name of ["allocatePayment", "allocatePaymentOldestFirst"]) {
      const body = source.slice(
        source.indexOf(`export async function ${name}`),
      );
      expect(body.slice(0, 300), name).toContain(
        'assertCan(context, "fees.collect")',
      );
      const end = body.indexOf("\n}\n");
      const fn = body.slice(0, end);
      expect(fn.indexOf("lockPayment("), name).toBeGreaterThan(-1);
      expect(fn.indexOf("lockPayment("), name).toBeLessThan(
        fn.indexOf("lockInvoices("),
      );
    }
    const lock = source.slice(source.indexOf("async function lockInvoices"));
    expect(lock.slice(0, 2000)).toMatch(
      /\.orderBy\(asc\(inv\.id\)\)\s*\.for\("update", \{ of: inv \}\)/,
    );
    expect(
      source.slice(
        source.indexOf("async function lockPayment"),
        source.indexOf("async function remainingOf"),
      ),
    ).toContain('.for("update")');
  });
  it("never update, delete, log or use floating-point money; reads need fees.read", () => {
    expect(source).not.toMatch(/\.update\(|\.delete\(|console\.\w+\(/);
    expect(source).not.toMatch(/parseFloat|toFixed|Math\.round/);
    for (const name of [
      "listAllocationsForPayment",
      "listAllocationsForInvoice",
    ]) {
      const body = source.slice(
        source.indexOf(`export async function ${name}`),
      );
      expect(body.slice(0, 300), name).toContain(
        'assertCan(context, "fees.read")',
      );
    }
  });
  it("the balance reads live allocations, not a stored number", () => {
    const invoices = read("src/modules/finance/invoices.ts");
    expect(invoices).toMatch(/allocatedForAccount\(\s*db,/);
    expect(invoices).toMatch(
      /allocatedByInvoice\(db, context\.tenantId, invoiceIds\)/,
    );
  });
});

describe("reversals (Phase 17B.1)", () => {
  const source = read("src/modules/finance/reversals.ts");
  it("need fees.manage, lock the payment first and only ever insert", () => {
    for (const name of ["reversePayment", "reversePaymentAllocation"]) {
      const body = source.slice(
        source.indexOf(`export async function ${name}`),
      );
      expect(body.slice(0, 300), name).toContain(
        'assertCan(context, "fees.manage")',
      );
      expect(body.slice(0, 2000), name).toContain('.for("update")');
    }
    expect(source).not.toMatch(/\.update\(|\.delete\(|console\.\w+\(/);
    expect(source).toContain(".insert(payReversals)");
    expect(source).toContain(".insert(allocReversals)");
  });
  it("every sum of allocations goes through the ledger's live filter", () => {
    const ledger = read("src/modules/finance/ledger.ts");
    expect(ledger).toMatch(
      /liveAllocationSql\(\)[\s\S]*payment_allocation_reversals|allocReversals/,
    );
    for (const file of [
      "src/modules/finance/invoices.ts",
      "src/modules/finance/allocations.ts",
      "src/modules/finance/payments.ts",
    ]) {
      expect(read(file), file).not.toMatch(/sum\(\$\{alloc\.amountPaise\}\)/);
    }
  });
});

describe("payment screens (Phase 17B.2)", () => {
  const actions = read("src/app/(admin)/admin/fees/payment-actions.ts");
  const names = [...actions.matchAll(/export async function (\w+)/g)].map(
    (m) => m[1]!,
  );
  const expected: Record<string, string> = {
    recordPaymentAction: "fees.collect",
    allocatePaymentAction: "fees.collect",
    allocateOldestFirstAction: "fees.collect",
    reversePaymentAction: "fees.manage",
    reverseAllocationAction: "fees.manage",
    resendReceiptAction: "messages.resend", // Phase 25B.2
  };
  it("are thin actions, each behind its permission before reading the form", () => {
    expect(names).toEqual(Object.keys(expected));
    expect(actions.startsWith('"use server"')).toBe(true);
    for (const name of names) {
      const body = actions.slice(actions.indexOf(`function ${name}`));
      const first = body.indexOf("requirePermission(");
      expect(body.slice(0, first), name).not.toMatch(/formText|form\.get/);
      expect(body.slice(first, first + 45), name).toContain(
        `"${expected[name]}"`,
      );
    }
  });
  it("never take the institute, branch, student, collector or paise from the form, and never log", () => {
    expect(actions).not.toMatch(
      /["'](tenantId|branchId|studentId|amountPaise|userId|collectedByUserId)["']/,
    );
    expect(actions).not.toMatch(/console\.\w+\(/);
    expect(actions.match(/feesFailureState\(error, form\)/g)).toHaveLength(6);
  });
  it("idempotency keys are made on the server when the page renders, never in browser code", () => {
    const forms = read("src/components/finance/payment-forms.tsx");
    expect(forms.startsWith('"use client"')).toBe(true);
    expect(forms).not.toMatch(/randomUUID|crypto\./);
    for (const page of [
      "src/app/(admin)/admin/fees/accounts/[accountId]/page.tsx",
      "src/app/(admin)/admin/fees/payments/[paymentId]/page.tsx",
    ]) {
      expect(read(page), page).toContain('from "node:crypto"');
      expect(read(page), page).toMatch(/idempotencyKey=\{randomUUID\(\)\}/);
    }
  });
  it("pages ask for fees.read and offer changes only with the right permission", () => {
    for (const page of [
      "src/app/(admin)/admin/fees/payments/page.tsx",
      "src/app/(admin)/admin/fees/payments/[paymentId]/page.tsx",
    ]) {
      expect(read(page), page).toContain('requirePermission("fees.read")');
    }
    const detail = read(
      "src/app/(admin)/admin/fees/payments/[paymentId]/page.tsx",
    );
    expect(detail).toContain('can(access, "fees.collect")');
    expect(detail).toContain('can(access, "fees.manage")');
    expect(detail).toMatch(/canManage && !reversed \?/);
    expect(
      read("src/app/(admin)/admin/fees/accounts/[accountId]/page.tsx"),
    ).toMatch(/canCollect \? \(\s*<section\s+aria-labelledby="record-heading"/);
  });
  it("shows payment problems with their own message, beside the right field", async () => {
    const errors = await import("@/modules/finance/errors");
    const { feesFailureState } =
      await import("@/app/(admin)/admin/fees/failure");
    expect(
      feesFailureState(new errors.PaymentDateInvalidError("future")),
    ).toMatchObject({ fieldErrors: { receivedOn: expect.any(String) } });
    expect(
      feesFailureState(new errors.AllocationExceedsInvoiceError("INV-000001")),
    ).toMatchObject({ fieldErrors: { amount: expect.any(String) } });
    for (const error of [
      new errors.IdempotencyKeyReusedError(),
      new errors.AllocationExceedsPaymentError(),
      new errors.InvoiceCancelledError("INV-000002"),
      new errors.InvoiceHasAllocationsError(),
      new errors.PaymentReversedError(),
    ]) {
      expect(feesFailureState(error)).toMatchObject({ message: error.message });
    }
    const { ZodError } = await import("zod");
    const state = feesFailureState(
      new ZodError([
        {
          code: "custom",
          path: ["lines", 0, "amount"],
          message: "Enter an amount in rupees.",
          input: "x",
        },
      ]),
    );
    expect(state).toMatchObject({
      fieldErrors: { amount: "Enter an amount in rupees." },
    });
  });
  it("method labels cover every method", async () => {
    const { PAYMENT_METHODS, paymentMethodLabel } =
      await import("@/modules/finance");
    for (const method of PAYMENT_METHODS) {
      expect(paymentMethodLabel(method)).toBeTruthy();
    }
  });
});

describe("receipts (Phase 18A.1)", () => {
  const source = read("src/modules/finance/receipts.ts");
  it("are issued inside the payment's transaction and lines inside the allocation's", () => {
    const payments = read("src/modules/finance/payments.ts");
    const record = payments.slice(
      payments.indexOf("export async function recordPayment"),
    );
    const tx = record.indexOf("db.transaction(");
    expect(tx).toBeGreaterThan(-1);
    expect(record.indexOf("await issueReceiptTx(tx, context,")).toBeGreaterThan(
      tx,
    );
    const allocations = read("src/modules/finance/allocations.ts");
    expect(allocations).toMatch(
      /await addReceiptLinesTx\(tx, context, payment, created\)/,
    );
  });
  it("reading needs fees.read, repair needs fees.collect; nothing is updated, deleted or logged", () => {
    expect(
      source.slice(source.indexOf("export async function getReceipt")),
    ).toMatch(/^[\s\S]{0,300}assertCan\(context, "fees\.read"\)/);
    expect(
      source.slice(source.indexOf("export async function ensureReceipt")),
    ).toMatch(/^[\s\S]{0,300}assertCan\(context, "fees\.collect"\)/);
    expect(source).not.toMatch(/\.update\(|\.delete\(|console\.\w+\(/);
  });
  it("numbers look like RCPT-000001", async () => {
    const { formatReceiptNumber } = await import("@/modules/finance");
    expect(formatReceiptNumber(1)).toBe("RCPT-000001");
    expect(formatReceiptNumber(1234567)).toBe("RCPT-1234567");
  });
});
