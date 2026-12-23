import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import { MockStorage } from "@/integrations/storage/mock";
import {
  confirmNewStudent,
  linkExistingStudent,
} from "@/modules/admissions/application-duplicates";
import {
  activateApplication,
  approveApplication,
  submitApplication,
} from "@/modules/admissions/application-workflow";
import {
  createApplication,
  selectBranchProgram,
} from "@/modules/admissions/applications";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  bootstrapOwnerUnchecked,
  grantMembershipUnchecked,
  setBranchScopeUnchecked,
} from "@/modules/identity-access/membership-store";
import {
  AccessDeniedError,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { ensureRoleTemplates } from "@/modules/identity-access/role-sync";
import {
  createBranch,
  createProgram,
  offerProgramAtBranch,
} from "@/modules/organisation";
import {
  allocatePayment,
  AllocationExceedsInvoiceError,
  AllocationExceedsPaymentError,
  auditExport,
  cancelFeeInvoice,
  createExpenseCategory,
  createFeeHead,
  createFeeStructure,
  dailyCashbook,
  decideRefund,
  cancelRefund,
  ExpenseError,
  generateFeeInvoice,
  getFeeAccountBalance,
  getFeeInvoice,
  getPaymentRecord,
  getReceipt,
  InvoiceHasAdjustmentsError,
  listExpenses,
  listRefunds,
  methodReconciliation,
  MoneyOutError,
  monthlyMoneyOut,
  PaymentHasRefundsError,
  recordAdjustment,
  recordExpense,
  recordPayment,
  requestRefund,
  reverseAdjustment,
  reversePayment,
  voidExpense,
  expenseBillLink,
  type RecordPaymentInput,
} from "@/modules/finance";
import { templateClause } from "./template-db";

/**
 * Phase 42 acceptance tests (ADR-0050) on a real, throwaway PostgreSQL database: the balance printed on receipts,
 * refunds with a second person's approval, write-offs and corrections, expenses with bills, the cashbook, the
 * reconciliation list, the monthly money-out report and audited exports; tenant isolation and wrong-role refusal.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_p42_${process.pid}_${Date.now()}`;
const testUrl = (() => {
  const url = new URL(adminUrl);
  url.pathname = `/${testDbName}`;
  return url.toString();
})();
const testEnv = {
  ...process.env,
  DATABASE_URL: testUrl,
  APP_ENV: "test",
  NODE_ENV: "test",
} as NodeJS.ProcessEnv;

let handle: DbHandle;
const script = { userId: null, source: "script" as const };
const ids = {} as Record<string, string>;
let owner: AccessContext;
let ownerBeta: AccessContext;
let accountant: AccessContext; // fees.read, fees.manage, fees.collect; every branch
let collectorSouth: AccessContext; // fees.read + fees.collect only, limited to south
let principal: AccessContext; // fees.read only
let teacher: AccessContext; // no fee permission
let today = ""; // YYYY-MM-DD, institute time zone

async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
) {
  const { rows } = await handle.pool.query(text, params);
  return rows as T[];
}
async function makeUser(email: string): Promise<string> {
  const [row] = await sql<{ id: string }>(
    "insert into users (name, email) values ($1, $2) returning id",
    [email.split("@")[0], email],
  );
  return row!.id;
}
async function makeTenant(slug: string): Promise<string> {
  const [row] = await sql<{ id: string }>(
    "insert into tenants (slug, name) values ($1, $2) returning id",
    [slug, `Institute ${slug}`],
  );
  await sql("insert into tenant_settings (tenant_id) values ($1)", [row!.id]);
  return row!.id;
}
async function member(tenantId: string, email: string, roleKey: string) {
  const userId = await makeUser(email);
  await grantMembershipUnchecked(handle.db, { tenantId, userId }, script);
  await assignRoleUnchecked(handle.db, { tenantId, userId, roleKey }, script);
  return userId;
}
async function contextOf(userId: string, tenantId: string) {
  const result = await resolveAccess(handle.db, { userId, tenantId });
  if (!result.ok) throw new Error(`expected access, got ${result.reason}`);
  return result.context;
}

let child = 0;
/** A new student enrolled at `pairId`; returns the enrollment, student and fee account. */
async function enrol(
  context: AccessContext,
  pairId: string,
  existingStudentId?: string,
  applicantName?: string,
) {
  const { id } = await createApplication(handle.db, context, {
    applicantName: applicantName ?? `Payment Child ${++child}`,
    dateOfBirth: "2014-06-30",
    guardianName: `Payment Guardian ${child}`,
    guardianPhone: "90000 12345",
  });
  if (existingStudentId) {
    await linkExistingStudent(handle.db, context, id, existingStudentId);
  } else {
    await confirmNewStudent(handle.db, context, id);
  }
  await selectBranchProgram(handle.db, context, id, pairId);
  await submitApplication(handle.db, context, id);
  await approveApplication(handle.db, context, id);
  const { enrollmentId } = await activateApplication(handle.db, context, id);
  const [account] = await sql<{ id: string; student_id: string }>(
    "select a.id, e.student_id from fee_accounts a join student_enrollments e on e.id = a.enrollment_id where a.enrollment_id = $1",
    [enrollmentId],
  );
  return {
    enrollmentId,
    accountId: account!.id,
    studentId: account!.student_id,
  };
}
const invoice = async (accountId: string, period?: string) => {
  const result = await generateFeeInvoice(handle.db, owner, {
    feeAccountId: accountId,
    ...(period ? { period } : {}),
  });
  if (result.status === "nothing_due") throw new Error("nothing due");
  return result.invoiceId;
};
const record = (
  accountId: string,
  extra: Partial<RecordPaymentInput> = {},
  context = accountant,
) =>
  recordPayment(handle.db, context, {
    feeAccountId: accountId,
    idempotencyKey: randomUUID(),
    amount: "1000",
    method: "cash",
    ...extra,
  });

beforeAll(async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${testDbName}"${templateClause()}`);
  await admin.end();
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    env: testEnv,
    stdio: "ignore",
  });
  handle = createDb(testUrl, { max: 16 });

  ids.alpha = await makeTenant("alpha");
  ids.beta = await makeTenant("beta");
  await ensureRoleTemplates(handle.db, ids.alpha);
  await ensureRoleTemplates(handle.db, ids.beta);
  const ownerAlphaId = await makeUser("owner-alpha@example.in");
  const ownerBetaId = await makeUser("owner-beta@example.in");
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: ownerAlphaId },
    script,
  );
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.beta, userId: ownerBetaId },
    script,
  );
  owner = await contextOf(ownerAlphaId, ids.alpha);
  ownerBeta = await contextOf(ownerBetaId, ids.beta);
  const [now] = await sql<{ p: string; d: string }>(
    "select to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM') as p, to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD') as d",
  );
  today = now!.d;

  ids.north = (
    await createBranch(handle.db, owner, { code: "north", name: "North" })
  ).id;
  ids.south = (
    await createBranch(handle.db, owner, { code: "south", name: "South" })
  ).id;
  ids.school = (
    await createProgram(handle.db, owner, {
      code: "school",
      name: "School",
      academicModel: "school",
    })
  ).id;
  ids.coaching = (
    await createProgram(handle.db, owner, {
      code: "coaching",
      name: "Coaching",
      academicModel: "coaching",
    })
  ).id;
  ids.pNorthSchool = (
    await offerProgramAtBranch(handle.db, owner, {
      branchId: ids.north,
      programId: ids.school,
    })
  ).id;
  ids.pSouthCoaching = (
    await offerProgramAtBranch(handle.db, owner, {
      branchId: ids.south,
      programId: ids.coaching,
    })
  ).id;
  ids.betaBranch = (
    await createBranch(handle.db, ownerBeta, { code: "main", name: "Main" })
  ).id;
  ids.betaProgram = (
    await createProgram(handle.db, ownerBeta, {
      code: "school",
      name: "School",
      academicModel: "school",
    })
  ).id;
  ids.pBeta = (
    await offerProgramAtBranch(handle.db, ownerBeta, {
      branchId: ids.betaBranch,
      programId: ids.betaProgram,
    })
  ).id;

  const tuition = (await createFeeHead(handle.db, owner, { name: "Tuition" }))
    .id;
  const admission = (
    await createFeeHead(handle.db, owner, { name: "Admission" })
  ).id;
  const recurring = {
    scheduleKind: "recurring" as const,
    intervalMonths: 1,
  };
  // North school: 1,000.00 a month plus a one-time 2,500.50. South coaching: 3,000.00 a month.
  await createFeeStructure(handle.db, owner, {
    feeHeadId: tuition,
    branchProgramId: ids.pNorthSchool,
    name: "School tuition",
    amount: "1000",
    ...recurring,
  });
  await createFeeStructure(handle.db, owner, {
    feeHeadId: admission,
    branchProgramId: ids.pNorthSchool,
    name: "Admission",
    amount: "2500.50",
    scheduleKind: "one_time",
  });
  await createFeeStructure(handle.db, owner, {
    feeHeadId: tuition,
    branchProgramId: ids.pSouthCoaching,
    name: "Coaching tuition",
    amount: "3000",
    ...recurring,
  });
  const betaHead = (
    await createFeeHead(handle.db, ownerBeta, { name: "Tuition" })
  ).id;
  await createFeeStructure(handle.db, ownerBeta, {
    feeHeadId: betaHead,
    branchProgramId: ids.pBeta,
    name: "Beta tuition",
    amount: "700",
    ...recurring,
  });

  const accountantId = await member(
    ids.alpha,
    "accountant@example.in",
    "accountant",
  );
  const principalId = await member(
    ids.alpha,
    "principal@example.in",
    "principal",
  );
  const teacherId = await member(ids.alpha, "teacher@example.in", "teacher");
  const [role] = await sql<{ id: string }>(
    "insert into roles (tenant_id, key, name) values ($1, 'collector', 'Fee collector') returning id",
    [ids.alpha],
  );
  await sql(
    "insert into role_permissions (tenant_id, role_id, permission_id) select $1, $2, id from permissions where key in ('fees.read', 'fees.collect')",
    [ids.alpha, role!.id],
  );
  const collectorId = await member(
    ids.alpha,
    "collector@example.in",
    "collector",
  );
  await setBranchScopeUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: collectorId, branchIds: [ids.south] },
    script,
  );
  accountant = await contextOf(accountantId, ids.alpha);
  collectorSouth = await contextOf(collectorId, ids.alpha);
  principal = await contextOf(principalId, ids.alpha);
  teacher = await contextOf(teacherId, ids.alpha);
});

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

const storage = new MockStorage("phase42-test-secret");
const pdfBytes = new TextEncoder().encode(
  "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n",
);
const day = () => today;

describe("the balance on the receipt", () => {
  it("stores the account's balance after each payment, and an advance as a negative balance", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const invoiceId = await invoice(accountId);
    const billed = (await getFeeInvoice(handle.db, owner, invoiceId))!
      .totalPaise;
    const first = await record(accountId, { amount: "1000" });
    const receipt1 = await getReceipt(handle.db, owner, {
      paymentId: first.paymentId,
    });
    expect(receipt1!.balanceAfterPaise).toBe(billed - 100000);
    const second = await record(accountId, {
      amount: String((billed - 100000) / 100 + 500),
    });
    const receipt2 = await getReceipt(handle.db, owner, {
      paymentId: second.paymentId,
    });
    expect(receipt2!.balanceAfterPaise).toBe(-50000);
    // The stored figure does not move when later things happen.
    await record(accountId, { amount: "200" });
    expect(
      (await getReceipt(handle.db, owner, { paymentId: first.paymentId }))!
        .balanceAfterPaise,
    ).toBe(billed - 100000);
  });

  it("refuses changing the stored balance", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const p = await record(accountId);
    await expect(
      sql("update receipts set balance_after_paise = 0 where payment_id = $1", [
        p.paymentId,
      ]),
    ).rejects.toThrow();
  });
});

describe("refunds", () => {
  it("refunds only the unapplied part, needs another person's approval, and blocks allocating held money", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const invoiceId = await invoice(accountId);
    const p = await record(accountId, { amount: "5000" });
    await allocatePayment(handle.db, accountant, {
      idempotencyKey: randomUUID(),
      paymentId: p.paymentId,
      lines: [{ invoiceId, amount: "1000" }],
    });
    // 4,000 unapplied: 4,500 is refused, by the service and by the database.
    await expect(
      requestRefund(handle.db, accountant, {
        paymentId: p.paymentId,
        amount: "4500",
        method: "cash",
        reason: "Left the course",
      }),
    ).rejects.toBeInstanceOf(MoneyOutError);
    const { id } = await requestRefund(handle.db, accountant, {
      paymentId: p.paymentId,
      amount: "3000",
      method: "cash",
      reason: "Left the course",
    });
    // Held money cannot be applied to an invoice: 1,000 is free, not 2,000.
    await expect(
      allocatePayment(handle.db, accountant, {
        idempotencyKey: randomUUID(),
        paymentId: p.paymentId,
        lines: [{ invoiceId, amount: "2000" }],
      }),
    ).rejects.toBeInstanceOf(AllocationExceedsPaymentError);
    // The requester cannot approve, even an owner who asked; the database refuses it too.
    const accountantRole = accountant;
    await expect(
      decideRefund(handle.db, accountantRole, {
        refundId: id,
        decision: "approve",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    const own = await requestRefund(handle.db, owner, {
      paymentId: p.paymentId,
      amount: "100",
      method: "cash",
      reason: "Owner asked",
    });
    await expect(
      decideRefund(handle.db, owner, { refundId: own.id, decision: "approve" }),
    ).rejects.toMatchObject({ reason: "self_decision" });
    await cancelRefund(handle.db, owner, own.id);
    await decideRefund(handle.db, owner, { refundId: id, decision: "approve" });
    await expect(
      decideRefund(handle.db, owner, { refundId: id, decision: "reject" }),
    ).rejects.toMatchObject({ reason: "state" });
    const view = await getPaymentRecord(handle.db, owner, p.paymentId);
    expect(view!.refundedPaise).toBe(300000);
    expect(view!.unallocatedPaise).toBe(100000);
    const [audit] = await sql<{ n: string }>(
      "select count(*) as n from audit_logs where action in ('refund.requested','refund.approved','refund.cancelled') and tenant_id = $1",
      [ids.alpha],
    );
    expect(Number(audit!.n)).toBeGreaterThanOrEqual(4);
    // A refund row is never deleted, and a decided one is never changed.
    await expect(
      sql("delete from fee_refunds where id = $1", [id]),
    ).rejects.toThrow(/never deleted/);
    await expect(
      sql("update fee_refunds set amount_paise = 1 where id = $1", [id]),
    ).rejects.toThrow();
  });

  it("asks for a reference for anything but cash, and refuses refunds of a reversed payment", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const p = await record(accountId, { amount: "500" });
    await expect(
      requestRefund(handle.db, accountant, {
        paymentId: p.paymentId,
        amount: "100",
        method: "upi",
        reason: "Paid twice",
      }),
    ).rejects.toThrow();
    await reversePayment(handle.db, owner, {
      paymentId: p.paymentId,
      reason: "Entered twice",
    });
    await expect(
      requestRefund(handle.db, accountant, {
        paymentId: p.paymentId,
        amount: "100",
        method: "cash",
        reason: "Paid twice",
      }),
    ).rejects.toMatchObject({ reason: "payment_reversed" });
  });

  it("refuses reversing a payment that has refunds", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const p = await record(accountId, { amount: "500" });
    await requestRefund(handle.db, accountant, {
      paymentId: p.paymentId,
      amount: "100",
      method: "cash",
      reason: "Paid twice",
    });
    await expect(
      reversePayment(handle.db, owner, {
        paymentId: p.paymentId,
        reason: "Mistake here",
      }),
    ).rejects.toBeInstanceOf(PaymentHasRefundsError);
  });

  it("refuses the wrong roles and other institutes", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const p = await record(accountId, { amount: "500" });
    const input = {
      paymentId: p.paymentId,
      amount: "100",
      method: "cash" as const,
      reason: "Paid twice",
    };
    await expect(
      requestRefund(handle.db, principal, input),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      requestRefund(handle.db, teacher, input),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(requestRefund(handle.db, ownerBeta, input)).rejects.toThrow(
      /not found|could not be found/i,
    );
    const { id } = await requestRefund(handle.db, accountant, input);
    await expect(
      decideRefund(handle.db, ownerBeta, { refundId: id, decision: "approve" }),
    ).rejects.toThrow();
    expect((await listRefunds(handle.db, ownerBeta)).length).toBe(0);
    // A south-only collector sees no north refund.
    expect(
      (await listRefunds(handle.db, collectorSouth)).some((r) => r.id === id),
    ).toBe(false);
    expect((await listRefunds(handle.db, owner)).some((r) => r.id === id)).toBe(
      true,
    );
  });
});

describe("adjustments", () => {
  it("writes off up to what is owed, lowers the outstanding, blocks cancelling, and reverses", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const invoiceId = await invoice(accountId);
    const before = (await getFeeInvoice(handle.db, owner, invoiceId))!;
    await expect(
      recordAdjustment(handle.db, owner, {
        invoiceId,
        kind: "write_off",
        amount: String(before.totalPaise / 100 + 1),
        reason: "Too much",
      }),
    ).rejects.toMatchObject({ reason: "over_invoice" });
    const { id } = await recordAdjustment(handle.db, owner, {
      invoiceId,
      kind: "write_off",
      amount: "500",
      reason: "Hardship",
    });
    const after = (await getFeeInvoice(handle.db, owner, invoiceId))!;
    expect(after.adjustedPaise).toBe(50000);
    expect(after.outstandingPaise).toBe(before.outstandingPaise - 50000);
    const balance = await getFeeAccountBalance(handle.db, owner, accountId);
    expect(balance!.adjustedPaise).toBe(50000);
    await expect(
      cancelFeeInvoice(handle.db, owner, { invoiceId, reason: "Wrong month" }),
    ).rejects.toBeInstanceOf(InvoiceHasAdjustmentsError);
    expect(
      (
        await reverseAdjustment(handle.db, owner, {
          adjustmentId: id,
          reason: "Undo it",
        })
      ).status,
    ).toBe("reversed");
    expect(
      (
        await reverseAdjustment(handle.db, owner, {
          adjustmentId: id,
          reason: "Undo it",
        })
      ).status,
    ).toBe("already_reversed");
    expect(
      (await getFeeInvoice(handle.db, owner, invoiceId))!.outstandingPaise,
    ).toBe(before.outstandingPaise);
    await cancelFeeInvoice(handle.db, owner, {
      invoiceId,
      reason: "Wrong month",
    });
    await expect(
      recordAdjustment(handle.db, owner, {
        invoiceId,
        kind: "correction",
        amount: "1",
        reason: "Late fix",
      }),
    ).rejects.toMatchObject({ reason: "invoice_cancelled" });
    await expect(
      sql("delete from fee_adjustments where id = $1", [id]),
    ).rejects.toThrow();
  });

  it("an allocation cannot pay what was written off", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const invoiceId = await invoice(accountId);
    const total = (await getFeeInvoice(handle.db, owner, invoiceId))!
      .totalPaise;
    await recordAdjustment(handle.db, owner, {
      invoiceId,
      kind: "write_off",
      amount: "1000",
      reason: "Hardship",
    });
    const p = await record(accountId, { amount: String(total / 100) });
    await expect(
      allocatePayment(handle.db, owner, {
        idempotencyKey: randomUUID(),
        paymentId: p.paymentId,
        lines: [{ invoiceId, amount: String(total / 100) }],
      }),
    ).rejects.toBeInstanceOf(AllocationExceedsInvoiceError);
    await allocatePayment(handle.db, owner, {
      idempotencyKey: randomUUID(),
      paymentId: p.paymentId,
      lines: [{ invoiceId, amount: String(total / 100 - 1000) }],
    });
    expect((await getFeeInvoice(handle.db, owner, invoiceId))!.status).toBe(
      "paid",
    );
  });

  it("is the owner's: the accountant and other institutes are refused", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const invoiceId = await invoice(accountId);
    const input = {
      invoiceId,
      kind: "write_off" as const,
      amount: "10",
      reason: "Hardship",
    };
    await expect(
      recordAdjustment(handle.db, accountant, input),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      recordAdjustment(handle.db, ownerBeta, input),
    ).rejects.toThrow();
  });
});

describe("expenses and the cashbook", () => {
  it("records an expense once, with its bill, voids it once, never deletes it", async () => {
    const { id: categoryId } = await createExpenseCategory(
      handle.db,
      owner,
      "Electricity",
    );
    const again = await createExpenseCategory(handle.db, owner, "electricity");
    expect(again.id).toBe(categoryId);
    const key = randomUUID();
    const input = {
      idempotencyKey: key,
      branchId: ids.north,
      categoryId,
      amount: "1234.50",
      method: "bank_transfer" as const,
      reference: "NEFT-1",
      paidBy: "Office",
      payee: "Power company",
    };
    const first = await recordExpense(handle.db, storage, accountant, input, {
      name: "bill.pdf",
      bytes: pdfBytes,
    });
    const second = await recordExpense(handle.db, storage, accountant, input, {
      name: "bill.pdf",
      bytes: pdfBytes,
    });
    expect(first.status).toBe("created");
    expect(second).toEqual({ id: first.id, status: "existing" });
    expect(
      await expenseBillLink(handle.db, storage, principal, first.id),
    ).toMatch(/./);
    expect(
      await expenseBillLink(handle.db, storage, ownerBeta, first.id),
    ).toBeNull();
    await expect(
      recordExpense(handle.db, storage, accountant, {
        ...input,
        idempotencyKey: randomUUID(),
        method: "upi",
        reference: "",
      }),
    ).rejects.toThrow();
    await expect(
      voidExpense(handle.db, accountant, {
        expenseId: first.id,
        reason: "Wrong amount",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await voidExpense(handle.db, owner, {
      expenseId: first.id,
      reason: "Wrong amount",
    });
    await expect(
      voidExpense(handle.db, owner, {
        expenseId: first.id,
        reason: "Wrong amount",
      }),
    ).rejects.toBeInstanceOf(ExpenseError);
    await expect(
      sql("delete from expenses where id = $1", [first.id]),
    ).rejects.toThrow(/never deleted/);
    await expect(
      sql("update expenses set amount_paise = 1 where id = $1", [first.id]),
    ).rejects.toThrow(/only voided, once/);
    const list = await listExpenses(handle.db, owner, {
      from: day(),
      to: day(),
    });
    expect(list.find((e) => e.id === first.id)!.voided?.reason).toBe(
      "Wrong amount",
    );
    await expect(
      recordExpense(handle.db, storage, principal, {
        ...input,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      recordExpense(handle.db, storage, ownerBeta, {
        ...input,
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toThrow();
  });

  it("adds up the day's money in and out by method, and lists each entry with its reference", async () => {
    const range = { from: day(), to: day() };
    const before = await dailyCashbook(handle.db, owner, range);
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const cashIn = await record(accountId, { amount: "700", method: "cash" });
    await record(accountId, {
      amount: "300",
      method: "upi",
      reference: "UPI-CB-1",
    });
    const reversed = await record(accountId, { amount: "999", method: "cash" });
    await reversePayment(handle.db, owner, {
      paymentId: reversed.paymentId,
      reason: "Entered twice",
    });
    const { id: categoryId } = await createExpenseCategory(
      handle.db,
      owner,
      "Stationery",
    );
    await recordExpense(handle.db, storage, accountant, {
      idempotencyKey: randomUUID(),
      branchId: ids.north,
      categoryId,
      amount: "120",
      method: "cash",
      paidBy: "Office",
    });
    const refund = await requestRefund(handle.db, accountant, {
      paymentId: cashIn.paymentId,
      amount: "50",
      method: "upi",
      reference: "UPI-RF-1",
      reason: "Overpaid",
    });
    await decideRefund(handle.db, owner, {
      refundId: refund.id,
      decision: "approve",
    });
    const after = await dailyCashbook(handle.db, owner, range);
    expect(after.totals.cash.inPaise - before.totals.cash.inPaise).toBe(70000);
    expect(after.totals.upi.inPaise - before.totals.upi.inPaise).toBe(30000);
    expect(after.totals.cash.outPaise - before.totals.cash.outPaise).toBe(
      12000,
    );
    expect(after.totals.upi.outPaise - before.totals.upi.outPaise).toBe(5000);
    const rec = await methodReconciliation(handle.db, owner, range, "upi");
    expect(rec.lines.map((l) => l.reference)).toEqual(
      expect.arrayContaining(["UPI-CB-1", "UPI-RF-1"]),
    );
    const months = await monthlyMoneyOut(handle.db, owner, {
      from: today.slice(0, 7),
      to: today.slice(0, 7),
    });
    expect(months[0]!.refundsPaise).toBeGreaterThanOrEqual(5000);
    expect(months[0]!.expensesByCategory.Stationery).toBe(12000);
    // Another institute sees none of it.
    const beta = await dailyCashbook(handle.db, ownerBeta, range);
    expect(beta.inPaise + beta.outPaise).toBe(0);
    await expect(
      dailyCashbook(handle.db, teacher, range),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("an export needs fees.export and is audited without its rows", async () => {
    await expect(
      auditExport(handle.db, principal, "cashbook", { from: today }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await auditExport(handle.db, accountant, "cashbook", {
      from: today,
      to: today,
    });
    const [row] = await sql<{ new_values: Record<string, string> }>(
      "select new_values from audit_logs where action = 'report.exported' and tenant_id = $1 order by created_at desc limit 1",
      [ids.alpha],
    );
    expect(row!.new_values).toEqual({
      report: "cashbook",
      from: today,
      to: today,
    });
    // Phase 54: the route also records how many rows left the system.
    await auditExport(handle.db, accountant, "expenses", { from: today }, 7);
    const [counted] = await sql<{ new_values: Record<string, unknown> }>(
      "select new_values from audit_logs where action = 'report.exported' and tenant_id = $1 order by created_at desc limit 1",
      [ids.alpha],
    );
    expect(counted!.new_values).toEqual({
      report: "expenses",
      from: today,
      rows: 7,
    });
  });
});
