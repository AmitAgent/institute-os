import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { createDb, type DbHandle } from "@/lib/db";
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
import {
  downloadReceipt,
  receiptDocument,
} from "@/modules/finance/receipt-pdf";
import {
  getMyChild,
  getMyChildFees,
  listMyChildReceipts,
  listMyChildren,
} from "@/modules/parent-portal";
import { downloadMyChildReceipt } from "@/modules/parent-portal/receipt-download";
import { createGuardian } from "@/modules/students/guardians";
import { linkGuardian, revokeLink, verifyLink } from "@/modules/students/links";
import {
  createGuardianPortalAccess,
  revokeGuardianPortalAccess,
} from "@/modules/students/portal-access";
import { setEnrollmentGuardianVisibility } from "@/modules/students/enrollments";
import { ensureRoleTemplates } from "@/modules/identity-access/role-sync";
import {
  createBranch,
  createProgram,
  offerProgramAtBranch,
} from "@/modules/organisation";
import {
  AllocationExceedsInvoiceError,
  AllocationExceedsPaymentError,
  FinanceNotFoundError,
  IdempotencyKeyReusedError,
  InvoiceCancelledError,
  InvoiceHasAllocationsError,
  PaymentReversedError,
  allocatePayment,
  allocatePaymentOldestFirst,
  cancelFeeInvoice,
  collectionsByMethod,
  dailyCollections,
  ensureReceipt,
  monthlyCollections,
  outstandingByBranchProgram,
  getFeeInvoice,
  getReceipt,
  listAllocationsForInvoice,
  listAllocationsForPayment,
  PaymentDateInvalidError,
  createFeeHead,
  createFeeStructure,
  generateFeeInvoice,
  getFeeAccountBalance,
  getPaymentRecord,
  listPaymentRecords,
  recordPayment,
  reversePayment,
  reversePaymentAllocation,
  type RecordPaymentInput,
} from "@/modules/finance";
import { templateClause } from "./template-db";

/**
 * Phase 17 acceptance tests on a real, throwaway PostgreSQL database: recording payments once (17A.1). Later
 * checkpoints add allocation and reversal tests to this file. Months are relative to the current month in the
 * institute's time zone, so the suite does not depend on the date it runs.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_pay_${process.pid}_${Date.now()}`;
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
let current = ""; // this month, YYYY-MM, institute time zone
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
function shift(period: string, months: number): string {
  const [y, m] = period.split("-").map(Number);
  const index = y! * 12 + (m! - 1) + months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}
function shiftDay(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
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
const countPayments = async (where = "true", params: unknown[] = []) =>
  Number(
    (
      await sql<{ n: string }>(
        `select count(*) as n from payments where ${where}`,
        params,
      )
    )[0]!.n,
  );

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
  current = now!.p;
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

describe("recording a payment (17A.1)", () => {
  it("stores the payment with its collector, account, branch and student, in whole paise, and audits it", async () => {
    const { accountId, studentId } = await enrol(owner, ids.pNorthSchool);
    const result = await record(accountId, {
      amount: "1,250.75",
      method: "upi",
      reference: " UPI-12345 ",
      note: "paid at the counter",
    });
    expect(result.status).toBe("created");
    const [row] = await sql<Record<string, unknown>>(
      "select *, received_on::text as received_on from payments where id = $1",
      [result.paymentId],
    );
    expect(row).toMatchObject({
      tenant_id: ids.alpha,
      fee_account_id: accountId,
      branch_id: ids.north,
      student_id: studentId,
      method: "upi",
      reference: "UPI-12345",
      amount_paise: "125075",
      received_on: today,
      note: "paid at the counter",
      collected_by_user_id: accountant.userId,
    });
    const view = (await getPaymentRecord(
      handle.db,
      principal,
      result.paymentId,
    ))!;
    expect(view).toMatchObject({
      amountPaise: 125075,
      method: "upi",
      branchName: "North",
      programName: "School",
      collectedByName: "accountant",
    });
    const audit = await sql<{ new_values: Record<string, unknown> }>(
      "select new_values from audit_logs where action = 'payment.recorded' and resource_id = $1",
      [result.paymentId],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]!.new_values).toMatchObject({
      amountPaise: 125075,
      method: "upi",
    });
  });

  it("the same key twice gives one payment; the same key with other details is refused", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const key = randomUUID();
    const first = await record(accountId, { idempotencyKey: key });
    const again = await record(accountId, { idempotencyKey: key });
    expect(again).toEqual({ status: "existing", paymentId: first.paymentId });
    await expect(
      record(accountId, { idempotencyKey: key, amount: "999" }),
    ).rejects.toBeInstanceOf(IdempotencyKeyReusedError);
    expect(await countPayments("idempotency_key = $1", [key])).toBe(1);
    const audits = await sql(
      "select 1 from audit_logs where action = 'payment.recorded' and resource_id = $1",
      [first.paymentId],
    );
    expect(audits).toHaveLength(1);
  });

  it("the same key in parallel gives exactly one payment", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const key = randomUUID();
    for (let round = 0; round < 3; round++) {
      const results = await Promise.all(
        Array.from({ length: 10 }, () =>
          record(accountId, { idempotencyKey: `${key}-${round}` }),
        ),
      );
      expect(new Set(results.map((r) => r.paymentId)).size).toBe(1);
      expect(results.filter((r) => r.status === "created")).toHaveLength(1);
      expect(
        await countPayments("idempotency_key = $1", [`${key}-${round}`]),
      ).toBe(1);
    }
  });

  it("refuses a zero, negative, fractional-paise or oversized amount, a missing reference, and bad days", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    for (const amount of ["0", "-5", "10.001", "abc", "10000001", 0, -1, 1.5]) {
      await expect(record(accountId, { amount })).rejects.toBeInstanceOf(
        ZodError,
      );
    }
    await expect(
      record(accountId, { method: "upi", reference: "" }),
    ).rejects.toBeInstanceOf(ZodError);
    await expect(
      record(accountId, { method: "cheque" }),
    ).rejects.toBeInstanceOf(ZodError);
    await expect(
      record(accountId, { receivedOn: "2026-02-30" }),
    ).rejects.toBeInstanceOf(ZodError);
    await expect(
      record(accountId, { receivedOn: shiftDay(today, 1) }),
    ).rejects.toMatchObject({ reason: "future" });
    await expect(
      record(accountId, { receivedOn: shiftDay(today, -400) }),
    ).rejects.toBeInstanceOf(PaymentDateInvalidError);
    await expect(
      record(accountId, { idempotencyKey: "short" }),
    ).rejects.toBeInstanceOf(ZodError);
    const ok = await record(accountId, {
      receivedOn: shiftDay(today, -30),
      method: "bank_transfer",
      reference: "NEFT 998877",
    });
    expect(ok.status).toBe("created");
    expect(await countPayments("fee_account_id = $1", [accountId])).toBe(1);
  });
});

describe("a payment before allocation (17A.1)", () => {
  it("is stored but covers no invoice until it is allocated", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    await invoice(accountId);
    await invoice(accountId, shift(current, 1));
    const before = await getFeeAccountBalance(handle.db, owner, accountId);
    expect(before).toEqual({
      adjustedPaise: 0,
      invoicedPaise: 100000 * 2 + 250050,
      allocatedPaise: 0,
      balancePaise: 100000 * 2 + 250050,
    });
    await record(accountId, { amount: "5000" });
    expect(await getFeeAccountBalance(handle.db, owner, accountId)).toEqual(
      before,
    );
  });
});

describe("who records and sees payments (17A.1)", () => {
  it("fees.collect records; fees.read alone and no fee permission cannot", async () => {
    const north = await enrol(owner, ids.pNorthSchool);
    const south = await enrol(owner, ids.pSouthCoaching);
    for (const context of [principal, teacher]) {
      await expect(record(north.accountId, {}, context)).rejects.toBeInstanceOf(
        AccessDeniedError,
      );
    }
    expect((await record(north.accountId, {}, owner)).status).toBe("created");
    expect((await record(south.accountId, {}, collectorSouth)).status).toBe(
      "created",
    );
    // Branch scope: the south collector cannot record at, or see, a north account's payments.
    await expect(
      record(north.accountId, {}, collectorSouth),
    ).rejects.toBeInstanceOf(FinanceNotFoundError);
    const seen = await listPaymentRecords(handle.db, collectorSouth);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((p) => p.branchId === ids.south)).toBe(true);
    await expect(listPaymentRecords(handle.db, teacher)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
  });

  it("institutes are isolated, and malformed ids are 'not found'", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const { paymentId } = await record(accountId);
    await expect(record(accountId, {}, ownerBeta)).rejects.toBeInstanceOf(
      FinanceNotFoundError,
    );
    expect(await getPaymentRecord(handle.db, ownerBeta, paymentId)).toBeNull();
    expect(
      (await listPaymentRecords(handle.db, ownerBeta)).map((p) => p.id),
    ).not.toContain(paymentId);
    await expect(record("not-a-uuid")).rejects.toBeInstanceOf(
      FinanceNotFoundError,
    );
    expect(await getPaymentRecord(handle.db, owner, "nope")).toBeNull();
    // An idempotency key is per institute: beta may use the same text.
    const beta = await enrol(ownerBeta, ids.pBeta);
    const key = randomUUID();
    await record(accountId, { idempotencyKey: key });
    expect(
      (await record(beta.accountId, { idempotencyKey: key }, ownerBeta)).status,
    ).toBe("created");
    expect(
      await listPaymentRecords(handle.db, owner, { method: "upi" }),
    ).toEqual(
      (await listPaymentRecords(handle.db, owner)).filter(
        (p) => p.method === "upi",
      ),
    );
    expect(
      (
        await listPaymentRecords(handle.db, owner, { feeAccountId: accountId })
      ).every((p) => p.feeAccountId === accountId),
    ).toBe(true);
  });
});

describe("what the database refuses (17A.1)", () => {
  it("changing or deleting a payment, a duplicate key, bad amounts and methods, and a student that is not the account's", async () => {
    const one = await enrol(owner, ids.pNorthSchool);
    const other = await enrol(owner, ids.pNorthSchool);
    const { paymentId } = await record(one.accountId);
    await expect(
      sql("update payments set amount_paise = 1 where id = $1", [paymentId]),
    ).rejects.toThrow(/never change/);
    await expect(
      sql("delete from payments where id = $1", [paymentId]),
    ).rejects.toThrow(/never deleted/);
    const insert = (over: Record<string, unknown>) =>
      handle.pool.query(
        "insert into payments (tenant_id, fee_account_id, branch_id, student_id, method, reference, amount_paise, received_on, idempotency_key, collected_by_user_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
        [
          over.tenant ?? ids.alpha,
          one.accountId,
          over.branch ?? ids.north,
          over.student ?? one.studentId,
          over.method ?? "cash",
          over.reference ?? null,
          over.amount ?? 100,
          today,
          over.key ?? randomUUID(),
          owner.userId,
        ],
      );
    const [existing] = await sql<{ idempotency_key: string }>(
      "select idempotency_key from payments where id = $1",
      [paymentId],
    );
    await expect(insert({ key: existing!.idempotency_key })).rejects.toThrow(
      /payments_idempotency_key/,
    );
    for (const amount of [0, -100, 1_000_000_001]) {
      await expect(insert({ amount })).rejects.toThrow(/payments_amount_valid/);
    }
    await expect(insert({ amount: "10.5" })).rejects.toThrow(
      /invalid input syntax/,
    );
    await expect(insert({ method: "cheque" })).rejects.toThrow(
      /payments_method_valid/,
    );
    await expect(insert({ method: "upi" })).rejects.toThrow(
      /payments_reference_valid/,
    );
    await expect(insert({ student: other.studentId })).rejects.toThrow(
      /payments_student_matches_account|student of its fee account/,
    );
    await expect(insert({ branch: ids.south })).rejects.toThrow(
      /payments_account_fk/,
    );
    await expect(insert({ tenant: ids.beta })).rejects.toThrow(
      /payments_account_fk|payments_student_fk|student of its fee account/,
    );
    await expect(insert({ key: "short" })).rejects.toThrow(
      /payments_idempotency_key_length/,
    );
  });
});

const oldestFirst = (
  paymentId: string,
  context = accountant,
  key = randomUUID(),
) =>
  allocatePaymentOldestFirst(handle.db, context, {
    paymentId,
    idempotencyKey: key,
  });
const allocate = (
  paymentId: string,
  lines: { invoiceId: string; amount: string | number }[],
  context = accountant,
  key = randomUUID(),
) =>
  allocatePayment(handle.db, context, {
    paymentId,
    idempotencyKey: key,
    lines,
  });
const outstanding = async (invoiceId: string) =>
  (await getFeeInvoice(handle.db, owner, invoiceId))!.outstandingPaise;
const balance = (accountId: string) =>
  getFeeAccountBalance(handle.db, owner, accountId);

describe("allocating a payment (17A.2)", () => {
  it("oldest due first, keeps the remainder as an advance, and the balance reads the allocations", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const first = await invoice(accountId); // 1,000.00 + 2,500.50 one-time
    const second = await invoice(accountId, shift(current, 1)); // 1,000.00
    const { paymentId } = await record(accountId, { amount: "5000" });
    const result = await oldestFirst(paymentId);
    expect(result).toEqual({
      status: "created",
      allocatedPaise: 350050 + 100000,
      remainingPaise: 500000 - 450050,
    });
    expect(await outstanding(first)).toBe(0);
    expect(await outstanding(second)).toBe(0);
    expect((await getFeeInvoice(handle.db, owner, first))!.status).toBe("paid");
    expect(await balance(accountId)).toEqual({
      adjustedPaise: 0,
      invoicedPaise: 450050,
      allocatedPaise: 450050,
      balancePaise: 0,
    });
    const view = (await getPaymentRecord(handle.db, owner, paymentId))!;
    expect(view).toMatchObject({
      allocatedPaise: 450050,
      unallocatedPaise: 49950,
    });

    // The advance pays part of a later invoice.
    const third = await invoice(accountId, shift(current, 2));
    expect(await oldestFirst(paymentId)).toEqual({
      status: "created",
      allocatedPaise: 49950,
      remainingPaise: 0,
    });
    const thirdView = (await getFeeInvoice(handle.db, owner, third))!;
    expect(thirdView).toMatchObject({
      status: "partly_paid",
      allocatedPaise: 49950,
      outstandingPaise: 100000 - 49950,
    });
    expect(await balance(accountId)).toEqual({
      adjustedPaise: 0,
      invoicedPaise: 550050,
      allocatedPaise: 500000,
      balancePaise: 50050,
    });
    // Nothing left: a further request allocates nothing and creates nothing.
    expect(await oldestFirst(paymentId)).toEqual({
      status: "nothing_to_allocate",
      allocatedPaise: 0,
      remainingPaise: 0,
    });
    expect(
      (await listAllocationsForPayment(handle.db, principal, paymentId))
        .map((a) => a.amountPaise)
        .sort((a, b) => a - b),
    ).toEqual([49950, 100000, 350050]);
    expect(
      (await listAllocationsForInvoice(handle.db, principal, third)).map(
        (a) => a.amountPaise,
      ),
    ).toEqual([49950]);
    const audits = await sql(
      "select 1 from audit_logs where action = 'payment.allocated' and resource_id = $1",
      [paymentId],
    );
    expect(audits).toHaveLength(2);
  });

  it("chosen amounts: refused over the invoice or the payment, and a repeated request creates nothing", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const a = await invoice(accountId); // 3,500.50
    const b = await invoice(accountId, shift(current, 1)); // 1,000.00
    const { paymentId } = await record(accountId, { amount: "2000" });
    await expect(
      allocate(paymentId, [{ invoiceId: b, amount: "1000.01" }]),
    ).rejects.toBeInstanceOf(AllocationExceedsInvoiceError);
    await expect(
      allocate(paymentId, [
        { invoiceId: a, amount: "1500" },
        { invoiceId: b, amount: "600" },
      ]),
    ).rejects.toBeInstanceOf(AllocationExceedsPaymentError);
    await expect(
      allocate(paymentId, [
        { invoiceId: a, amount: "1" },
        { invoiceId: a, amount: "1" },
      ]),
    ).rejects.toBeInstanceOf(ZodError);
    for (const amount of ["0", "-1", "0.001"]) {
      await expect(
        allocate(paymentId, [{ invoiceId: a, amount }]),
      ).rejects.toBeInstanceOf(ZodError);
    }
    const key = randomUUID();
    const done = await allocate(
      paymentId,
      [
        { invoiceId: a, amount: "1,200.25" },
        { invoiceId: b, amount: "500" },
      ],
      accountant,
      key,
    );
    expect(done).toEqual({
      status: "created",
      allocatedPaise: 170025,
      remainingPaise: 200000 - 170025,
    });
    expect(
      await allocate(
        paymentId,
        [{ invoiceId: a, amount: "1" }],
        accountant,
        key,
      ),
    ).toEqual({
      status: "existing",
      allocatedPaise: 170025,
      remainingPaise: 29975,
    });
    expect(await outstanding(a)).toBe(350050 - 120025);
    expect(await outstanding(b)).toBe(50000);
    expect((await getFeeInvoice(handle.db, owner, b))!.status).toBe(
      "partly_paid",
    );
  });

  it("one payment split across a student's two accounts; each ledger stays separate", async () => {
    const school = await enrol(owner, ids.pNorthSchool);
    const coaching = await enrol(owner, ids.pSouthCoaching, school.studentId);
    expect(coaching.studentId).toBe(school.studentId);
    const s1 = await invoice(school.accountId); // 3,500.50
    const c1 = await invoice(coaching.accountId); // 3,000.00
    const { paymentId } = await record(school.accountId, { amount: "6000" });
    await allocate(paymentId, [
      { invoiceId: s1, amount: "3500.50" },
      { invoiceId: c1, amount: "2499.50" },
    ]);
    expect(await balance(school.accountId)).toEqual({
      adjustedPaise: 0,
      invoicedPaise: 350050,
      allocatedPaise: 350050,
      balancePaise: 0,
    });
    expect(await balance(coaching.accountId)).toEqual({
      adjustedPaise: 0,
      invoicedPaise: 300000,
      allocatedPaise: 249950,
      balancePaise: 50050,
    });
    expect(
      (
        await listPaymentRecords(handle.db, owner, {
          feeAccountId: coaching.accountId,
        })
      ).map((p) => p.id),
    ).toEqual([paymentId]);
    // A branch-limited collector sees neither the north payment nor can use it on the south invoice.
    await expect(oldestFirst(paymentId, collectorSouth)).rejects.toBeInstanceOf(
      FinanceNotFoundError,
    );
    // A south payment cannot reach the north invoice for that collector, but can pay the south one.
    const south = await record(
      coaching.accountId,
      { amount: "1000" },
      collectorSouth,
    );
    const r = await oldestFirst(south.paymentId, collectorSouth);
    expect(r).toEqual({
      status: "created",
      allocatedPaise: 50050,
      remainingPaise: 100000 - 50050,
    });
    await expect(
      allocate(
        south.paymentId,
        [{ invoiceId: s1, amount: "1" }],
        collectorSouth,
      ),
    ).rejects.toBeInstanceOf(FinanceNotFoundError);
  });

  it("refuses another student's invoice, a cancelled invoice, and cancelling an invoice that is paid", async () => {
    const one = await enrol(owner, ids.pNorthSchool);
    const other = await enrol(owner, ids.pNorthSchool);
    const mine = await invoice(one.accountId);
    const theirs = await invoice(other.accountId);
    const { paymentId } = await record(one.accountId, { amount: "100" });
    await expect(
      allocate(paymentId, [{ invoiceId: theirs, amount: "1" }]),
    ).rejects.toBeInstanceOf(FinanceNotFoundError);
    await allocate(paymentId, [{ invoiceId: mine, amount: "50" }]);
    await expect(
      cancelFeeInvoice(handle.db, accountant, {
        invoiceId: mine,
        reason: "mistake",
      }),
    ).rejects.toBeInstanceOf(InvoiceHasAllocationsError);
    const later = await invoice(one.accountId, shift(current, 1));
    await cancelFeeInvoice(handle.db, accountant, {
      invoiceId: later,
      reason: "mistake",
    });
    await expect(
      allocate(paymentId, [{ invoiceId: later, amount: "1" }]),
    ).rejects.toBeInstanceOf(InvoiceCancelledError);
    // Oldest-first skips cancelled invoices.
    expect(await oldestFirst(paymentId)).toEqual({
      status: "created",
      allocatedPaise: 5000,
      remainingPaise: 0,
    });
  });

  it("permissions and institutes", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const inv = await invoice(accountId);
    const { paymentId } = await record(accountId);
    for (const context of [principal, teacher]) {
      await expect(oldestFirst(paymentId, context)).rejects.toBeInstanceOf(
        AccessDeniedError,
      );
      await expect(
        allocate(paymentId, [{ invoiceId: inv, amount: "1" }], context),
      ).rejects.toBeInstanceOf(AccessDeniedError);
    }
    await expect(oldestFirst(paymentId, ownerBeta)).rejects.toBeInstanceOf(
      FinanceNotFoundError,
    );
    await expect(oldestFirst("nope")).rejects.toBeInstanceOf(
      FinanceNotFoundError,
    );
    expect(
      await listAllocationsForPayment(handle.db, ownerBeta, paymentId),
    ).toEqual([]);
    expect((await oldestFirst(paymentId, owner)).status).toBe("created");
  });
});

describe("allocation under concurrency (17A.2)", () => {
  it("payments racing for one invoice never over-pay it (repeated)", async () => {
    for (let round = 0; round < 5; round++) {
      const { accountId } = await enrol(owner, ids.pNorthSchool);
      const target = await invoice(accountId); // 3,500.50
      const payments = await Promise.all(
        Array.from({ length: 6 }, () =>
          record(accountId, { amount: "3500.50" }),
        ),
      );
      const results = await Promise.allSettled(
        payments.map((p) =>
          allocate(p.paymentId, [{ invoiceId: target, amount: "3500.50" }]),
        ),
      );
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      for (const r of results) {
        if (r.status === "rejected") {
          expect(r.reason).toBeInstanceOf(AllocationExceedsInvoiceError);
        }
      }
      expect(await outstanding(target)).toBe(0);
      const [sum] = await sql<{ s: string }>(
        "select sum(amount_paise)::text as s from payment_allocations where invoice_id = $1",
        [target],
      );
      expect(sum!.s).toBe("350050");
    }
  });

  it("parallel requests on one payment never spend more than it holds (repeated)", async () => {
    for (let round = 0; round < 5; round++) {
      const { accountId } = await enrol(owner, ids.pNorthSchool);
      const invoices = [];
      for (let m = 0; m < 4; m++) {
        invoices.push(await invoice(accountId, shift(current, m)));
      }
      const { paymentId } = await record(accountId, { amount: "4000" });
      const results = await Promise.allSettled([
        oldestFirst(paymentId),
        oldestFirst(paymentId),
        ...invoices.map((id) =>
          allocate(paymentId, [{ invoiceId: id, amount: "1000" }]),
        ),
      ]);
      expect(results.some((r) => r.status === "fulfilled")).toBe(true);
      const [sum] = await sql<{ s: string }>(
        "select coalesce(sum(amount_paise), 0)::text as s from payment_allocations where payment_id = $1",
        [paymentId],
      );
      expect(Number(sum!.s)).toBeLessThanOrEqual(400000);
      for (const id of invoices) {
        expect(await outstanding(id)).toBeGreaterThanOrEqual(0);
      }
      expect(
        (await getPaymentRecord(handle.db, owner, paymentId))!.unallocatedPaise,
      ).toBe(400000 - Number(sum!.s));
    }
  });
});

describe("what the database refuses (17A.2)", () => {
  it("over-allocation, another student's or a cancelled invoice, cancelling a paid invoice, and changing allocations", async () => {
    const one = await enrol(owner, ids.pNorthSchool);
    const other = await enrol(owner, ids.pNorthSchool);
    const target = await invoice(one.accountId); // 3,500.50
    const theirs = await invoice(other.accountId);
    const small = await record(one.accountId, { amount: "100" });
    const big = await record(one.accountId, { amount: "9000" });
    const raw = (paymentId: string, invoiceId: string, amount: number) =>
      handle.pool.query(
        "insert into payment_allocations (tenant_id, payment_id, invoice_id, fee_account_id, period_month, amount_paise, idempotency_key, allocated_by_user_id) select tenant_id, $1, id, fee_account_id, period_month, $3, $4, $5 from fee_invoices where id = $2",
        [paymentId, invoiceId, amount, randomUUID(), owner.userId],
      );
    await expect(raw(small.paymentId, target, 10001)).rejects.toThrow(
      /payment_allocations_within_payment|exceed the amount paid/,
    );
    await expect(raw(big.paymentId, target, 350051)).rejects.toThrow(
      /payment_allocations_within_invoice|still owes/,
    );
    // A valid allocation goes through the service, which adds its receipt line (18A.1).
    await allocate(big.paymentId, [{ invoiceId: target, amount: "3500" }]);
    await expect(raw(small.paymentId, target, 51)).rejects.toThrow(
      /payment_allocations_within_invoice|still owes/,
    );
    await expect(raw(big.paymentId, theirs, 1)).rejects.toThrow(
      /payment_allocations_same_student|own student/,
    );
    await expect(
      sql(
        "insert into fee_invoice_cancellations (tenant_id, invoice_id, reason, cancelled_by_user_id) values ($1, $2, 'raw', $3)",
        [ids.alpha, target, owner.userId],
      ),
    ).rejects.toThrow(
      /fee_invoice_cancellations_unallocated|reverse the payment/,
    );
    const later = await invoice(one.accountId, shift(current, 1));
    await sql(
      "insert into fee_invoice_cancellations (tenant_id, invoice_id, reason, cancelled_by_user_id) values ($1, $2, 'raw', $3)",
      [ids.alpha, later, owner.userId],
    );
    await expect(raw(big.paymentId, later, 1)).rejects.toThrow(
      /payment_allocations_invoice_live|cancelled invoice/,
    );
    await expect(
      sql(
        "update payment_allocations set amount_paise = 1 where payment_id = $1",
        [big.paymentId],
      ),
    ).rejects.toThrow(/never change/);
    await expect(
      sql("delete from payment_allocations where payment_id = $1", [
        big.paymentId,
      ]),
    ).rejects.toThrow(/never deleted/);
    await expect(
      handle.pool.query(
        "insert into payment_allocations (tenant_id, payment_id, invoice_id, fee_account_id, period_month, amount_paise, idempotency_key, allocated_by_user_id) select tenant_id, $1, id, fee_account_id, period_month, 0, $3, $4 from fee_invoices where id = $2",
        [big.paymentId, target, randomUUID(), owner.userId],
      ),
    ).rejects.toThrow(/payment_allocations_amount_valid/);
  });
});

const reverse = (
  paymentId: string,
  context = accountant,
  reason = "entered twice",
) => reversePayment(handle.db, context, { paymentId, reason });
const reverseAllocation = (
  allocationId: string,
  context = accountant,
  reason = "wrong invoice",
) => reversePaymentAllocation(handle.db, context, { allocationId, reason });

describe("reversing payments and allocations (17B.1)", () => {
  it("reversing a payment reverses its allocations, restores every balance, and a second reversal does nothing", async () => {
    const school = await enrol(owner, ids.pNorthSchool);
    const coaching = await enrol(owner, ids.pSouthCoaching, school.studentId);
    const s1 = await invoice(school.accountId);
    const c1 = await invoice(coaching.accountId);
    const before = [
      await balance(school.accountId),
      await balance(coaching.accountId),
    ];
    const { paymentId } = await record(school.accountId, { amount: "7000" });
    await oldestFirst(paymentId);
    expect((await balance(school.accountId))!.balancePaise).toBe(0);
    expect((await balance(coaching.accountId))!.balancePaise).toBe(0);
    const rowsBefore = await sql(
      "select * from payment_allocations where payment_id = $1 order by id",
      [paymentId],
    );

    expect(await reverse(paymentId)).toEqual({
      status: "reversed",
      allocationsReversed: 2,
    });
    expect(await reverse(paymentId, owner, "again")).toEqual({
      status: "already_reversed",
      allocationsReversed: 0,
    });
    expect([
      await balance(school.accountId),
      await balance(coaching.accountId),
    ]).toEqual(before);
    expect(await outstanding(s1)).toBe(350050);
    expect(await outstanding(c1)).toBe(300000);
    expect((await getFeeInvoice(handle.db, owner, s1))!.status).toBe("unpaid");
    // The original rows are untouched; the reversal is new rows.
    expect(
      await sql(
        "select * from payment_allocations where payment_id = $1 order by id",
        [paymentId],
      ),
    ).toEqual(rowsBefore);
    const view = (await getPaymentRecord(handle.db, owner, paymentId))!;
    expect(view).toMatchObject({
      amountPaise: 700000,
      allocatedPaise: 0,
      unallocatedPaise: 0,
      reversal: { reason: "entered twice", reversedByName: "accountant" },
    });
    expect(
      (await listAllocationsForPayment(handle.db, owner, paymentId)).every(
        (a) => a.reversal?.reason === "entered twice",
      ),
    ).toBe(true);
    await expect(oldestFirst(paymentId)).rejects.toBeInstanceOf(
      PaymentReversedError,
    );
    await expect(
      allocate(paymentId, [{ invoiceId: s1, amount: "1" }]),
    ).rejects.toBeInstanceOf(PaymentReversedError);
    const audit = await sql<{ new_values: Record<string, unknown> }>(
      "select new_values from audit_logs where action = 'payment.reversed' and resource_id = $1",
      [paymentId],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]!.new_values).toMatchObject({
      allocationsReversed: 2,
      unallocatedPaise: 650050,
    });
    // Once its allocations are reversed, the invoice may be cancelled.
    expect(
      await cancelFeeInvoice(handle.db, accountant, {
        invoiceId: s1,
        reason: "billed by mistake",
      }),
    ).toEqual({ status: "cancelled" });
  });

  it("reversing one allocation puts the money back on the payment to allocate elsewhere", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const a = await invoice(accountId); // 3,500.50
    const b = await invoice(accountId, shift(current, 1)); // 1,000.00
    const { paymentId } = await record(accountId, { amount: "1000" });
    await allocate(paymentId, [{ invoiceId: a, amount: "1000" }]);
    const [allocation] = await listAllocationsForPayment(
      handle.db,
      owner,
      paymentId,
    );
    expect(await reverseAllocation(allocation!.id)).toEqual({
      status: "reversed",
      allocationsReversed: 1,
    });
    expect(await reverseAllocation(allocation!.id)).toEqual({
      status: "already_reversed",
      allocationsReversed: 0,
    });
    expect(await outstanding(a)).toBe(350050);
    expect(
      (await getPaymentRecord(handle.db, owner, paymentId))!.unallocatedPaise,
    ).toBe(100000);
    await allocate(paymentId, [{ invoiceId: b, amount: "1000" }]);
    expect(await outstanding(b)).toBe(0);
    expect(await balance(accountId)).toEqual({
      adjustedPaise: 0,
      invoicedPaise: 450050,
      allocatedPaise: 100000,
      balancePaise: 350050,
    });
    const audit = await sql(
      "select 1 from audit_logs where action = 'payment_allocation.reversed' and resource_id = $1",
      [paymentId],
    );
    expect(audit).toHaveLength(1);
  });

  it("needs fees.manage, the branch, and a reason", async () => {
    const north = await enrol(owner, ids.pNorthSchool);
    const inv = await invoice(north.accountId);
    const { paymentId } = await record(north.accountId);
    await allocate(paymentId, [{ invoiceId: inv, amount: "10" }]);
    const [allocation] = await listAllocationsForPayment(
      handle.db,
      owner,
      paymentId,
    );
    for (const context of [principal, teacher, collectorSouth]) {
      await expect(reverse(paymentId, context)).rejects.toBeInstanceOf(
        AccessDeniedError,
      );
      await expect(
        reverseAllocation(allocation!.id, context),
      ).rejects.toBeInstanceOf(AccessDeniedError);
    }
    await expect(reverse(paymentId, ownerBeta)).rejects.toBeInstanceOf(
      FinanceNotFoundError,
    );
    await expect(
      reverseAllocation(allocation!.id, ownerBeta),
    ).rejects.toBeInstanceOf(FinanceNotFoundError);
    await expect(reverse("nope")).rejects.toBeInstanceOf(FinanceNotFoundError);
    for (const reason of ["", "no", "x".repeat(501)]) {
      await expect(reverse(paymentId, owner, reason)).rejects.toBeInstanceOf(
        ZodError,
      );
    }
    expect(
      (await getPaymentRecord(handle.db, owner, paymentId))!.reversal,
    ).toBeNull();
  });

  it("a reversal racing new allocations never leaves a live allocation on a reversed payment (repeated)", async () => {
    for (let round = 0; round < 6; round++) {
      const { accountId } = await enrol(owner, ids.pNorthSchool);
      const a = await invoice(accountId);
      const b = await invoice(accountId, shift(current, 1));
      const { paymentId } = await record(accountId, { amount: "4500.50" });
      await allocate(paymentId, [{ invoiceId: a, amount: "100" }]);
      const results = await Promise.allSettled([
        oldestFirst(paymentId),
        reverse(paymentId),
        allocate(paymentId, [{ invoiceId: b, amount: "1000" }]),
        reverse(paymentId),
      ]);
      for (const r of results) {
        if (r.status === "rejected") {
          // Refused because the payment was reversed first, or because oldest-first already paid invoice b.
          expect(
            r.reason instanceof PaymentReversedError ||
              r.reason instanceof AllocationExceedsInvoiceError,
          ).toBe(true);
        }
      }
      const [live] = await sql<{ n: string }>(
        "select count(*) as n from payment_allocations x where payment_id = $1 and not exists (select 1 from payment_allocation_reversals r where r.allocation_id = x.id)",
        [paymentId],
      );
      expect(Number(live!.n)).toBe(0);
      expect(await outstanding(a)).toBe(350050);
      expect(await outstanding(b)).toBe(100000);
      const [reversals] = await sql<{ n: string }>(
        "select count(*) as n from payment_reversals where payment_id = $1",
        [paymentId],
      );
      expect(Number(reversals!.n)).toBe(1);
    }
  });
});

describe("what the database refuses (17B.1)", () => {
  it("no financial row can be changed or deleted, on raw SQL", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const a = await invoice(accountId);
    const later = await invoice(accountId, shift(current, 1));
    await cancelFeeInvoice(handle.db, owner, {
      invoiceId: later,
      reason: "test row",
    });
    const { paymentId } = await record(accountId);
    await allocate(paymentId, [{ invoiceId: a, amount: "10" }]);
    await reverse(paymentId);
    for (const table of [
      "fee_accounts",
      "fee_invoices",
      "fee_invoice_items",
      "fee_invoice_cancellations",
      "payments",
      "payment_allocations",
      "payment_reversals",
      "payment_allocation_reversals",
    ]) {
      const [row] = await sql<{ n: string }>(
        `select count(*) as n from ${table}`,
      );
      expect(Number(row!.n), table).toBeGreaterThan(0);
      await expect(
        sql(`update ${table} set created_at = created_at`),
        table,
      ).rejects.toThrow(/never change/);
      await expect(sql(`delete from ${table}`), table).rejects.toThrow(
        /never (be )?deleted|never change/,
      );
    }
  });

  it("a second reversal, a reversed payment left with live allocations, and allocating a reversed payment", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const a = await invoice(accountId);
    const one = await record(accountId);
    await allocate(one.paymentId, [{ invoiceId: a, amount: "10" }]);
    // Raw reversal row without reversing the allocation: refused at commit by the deferred trigger.
    await expect(
      sql(
        "insert into payment_reversals (tenant_id, payment_id, reason, reversed_by_user_id) values ($1, $2, 'raw', $3)",
        [ids.alpha, one.paymentId, owner.userId],
      ),
    ).rejects.toThrow(/payment_reversals_nothing_allocated|every allocation/);
    await reverse(one.paymentId);
    await expect(
      sql(
        "insert into payment_reversals (tenant_id, payment_id, reason, reversed_by_user_id) values ($1, $2, 'again', $3)",
        [ids.alpha, one.paymentId, owner.userId],
      ),
    ).rejects.toThrow(/payment_reversals_payment_key/);
    await expect(
      handle.pool.query(
        "insert into payment_allocations (tenant_id, payment_id, invoice_id, fee_account_id, period_month, amount_paise, idempotency_key, allocated_by_user_id) select tenant_id, $1, id, fee_account_id, period_month, 1, $3, $4 from fee_invoices where id = $2",
        [one.paymentId, a, randomUUID(), owner.userId],
      ),
    ).rejects.toThrow(/payment_allocations_payment_live|reversed payment/);
    // An allocation reversal must name its own payment, and its payment reversal must be that payment's.
    const two = await record(accountId);
    await allocate(two.paymentId, [{ invoiceId: a, amount: "10" }]);
    const [allocation] = await sql<{ id: string }>(
      "select id from payment_allocations where payment_id = $1",
      [two.paymentId],
    );
    const [otherReversal] = await sql<{ id: string }>(
      "select id from payment_reversals where payment_id = $1",
      [one.paymentId],
    );
    await expect(
      sql(
        "insert into payment_allocation_reversals (tenant_id, allocation_id, payment_id, reason, reversed_by_user_id) values ($1, $2, $3, 'raw', $4)",
        [ids.alpha, allocation!.id, one.paymentId, owner.userId],
      ),
    ).rejects.toThrow(/payment_allocation_reversals_allocation_fk/);
    await expect(
      sql(
        "insert into payment_allocation_reversals (tenant_id, allocation_id, payment_id, payment_reversal_id, reason, reversed_by_user_id) values ($1, $2, $3, $4, 'raw', $5)",
        [
          ids.alpha,
          allocation!.id,
          two.paymentId,
          otherReversal!.id,
          owner.userId,
        ],
      ),
    ).rejects.toThrow(/payment_allocation_reversals_payment_reversal_fk/);
    await expect(
      sql(
        "insert into payment_allocation_reversals (tenant_id, allocation_id, payment_id, reason, reversed_by_user_id) values ($1, $2, $3, ' ', $4)",
        [ids.alpha, allocation!.id, two.paymentId, owner.userId],
      ),
    ).rejects.toThrow(/payment_allocation_reversals_reason_valid/);
  });
});

const receiptOf = (paymentId: string, context: AccessContext = owner) =>
  getReceipt(handle.db, context, { paymentId });
const receiptCounter = async () =>
  Number(
    (
      await sql<{ n: number }>(
        "select coalesce((select last_number from receipt_counters where tenant_id = $1), 0) as n",
        [ids.alpha],
      )
    )[0]!.n,
  );

describe("receipts (18A.1)", () => {
  it("a payment is recorded with its receipt, and each allocation adds a line copied from stored rows", async () => {
    const school = await enrol(owner, ids.pNorthSchool);
    const coaching = await enrol(owner, ids.pSouthCoaching, school.studentId);
    const s1 = await invoice(school.accountId);
    const c1 = await invoice(coaching.accountId);
    const { paymentId } = await record(school.accountId, {
      amount: "5000",
      method: "upi",
      reference: "UPI-777",
    });
    const fresh = (await receiptOf(paymentId))!;
    expect(fresh).toMatchObject({
      status: "issued",
      amountPaise: 500000,
      method: "upi",
      reference: "UPI-777",
      receivedOn: today,
      collectedByName: "accountant",
      branchName: "North",
      programName: "School",
      lines: [],
    });
    expect(fresh.receiptNumber).toMatch(/^RCPT-\d{6}$/);
    expect(
      await getReceipt(handle.db, principal, { receiptId: fresh.id }),
    ).toEqual(fresh);
    await allocate(paymentId, [
      { invoiceId: s1, amount: "3500.50" },
      { invoiceId: c1, amount: "1000" },
    ]);
    const after = (await receiptOf(paymentId))!;
    expect(after.receiptNumber).toBe(fresh.receiptNumber);
    expect(
      after.lines.map((l) => [l.programName, l.amountPaise, l.reversed]).sort(),
    ).toEqual(
      [
        ["Coaching", 100000, false],
        ["School", 350050, false],
      ].sort(),
    );
    const audit = await sql(
      "select 1 from audit_logs where action = 'receipt.issued' and resource_id = $1",
      [paymentId],
    );
    expect(audit).toHaveLength(1);
  });

  it("retries, parallel retries and repair calls never make a second receipt or use up a number", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const key = randomUUID();
    const first = await record(accountId, { idempotencyKey: key });
    const before = await receiptCounter();
    await record(accountId, { idempotencyKey: key });
    await Promise.all(
      Array.from({ length: 10 }, () =>
        record(accountId, { idempotencyKey: key }),
      ),
    );
    expect(await ensureReceipt(handle.db, accountant, first.paymentId)).toEqual(
      {
        status: "existing",
        receiptNumber: (await receiptOf(first.paymentId))!.receiptNumber,
      },
    );
    expect(await receiptCounter()).toBe(before);
    const [count] = await sql<{ n: string }>(
      "select count(*) as n from receipts where payment_id = $1",
      [first.paymentId],
    );
    expect(Number(count!.n)).toBe(1);
  });

  it("parallel payments get different, gap-free receipt numbers", async () => {
    const accounts = [];
    for (let i = 0; i < 8; i++) {
      accounts.push((await enrol(owner, ids.pNorthSchool)).accountId);
    }
    const before = await receiptCounter();
    const payments = await Promise.all(accounts.map((id) => record(id)));
    const numbers = await Promise.all(
      payments.map(async (p) => (await receiptOf(p.paymentId))!.receiptNumber),
    );
    expect(new Set(numbers).size).toBe(8);
    expect(
      numbers.map((n) => Number(n.slice(5))).sort((a, b) => a - b),
    ).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((k) => before + k));
  });

  it("a reversed payment voids its receipt without changing it, and its number is never reused", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const a = await invoice(accountId);
    const one = await record(accountId, { amount: "2000" });
    await allocate(one.paymentId, [{ invoiceId: a, amount: "1500" }]);
    const [allocation] = await listAllocationsForPayment(
      handle.db,
      owner,
      one.paymentId,
    );
    await reverseAllocation(allocation!.id);
    await allocate(one.paymentId, [{ invoiceId: a, amount: "500" }]);
    const partly = (await receiptOf(one.paymentId))!;
    expect(partly.lines.map((l) => [l.amountPaise, l.reversed]).sort()).toEqual(
      [
        [150000, true],
        [50000, false],
      ].sort(),
    );
    const rowBefore = await sql(
      "select * from receipts where payment_id = $1",
      [one.paymentId],
    );
    await reverse(one.paymentId);
    const voided = (await receiptOf(one.paymentId))!;
    expect(voided.status).toBe("void");
    expect(voided.receiptNumber).toBe(partly.receiptNumber);
    expect(voided.lines.every((l) => l.reversed)).toBe(true);
    expect(
      await sql("select * from receipts where payment_id = $1", [
        one.paymentId,
      ]),
    ).toEqual(rowBefore);
    const next = await record(accountId);
    const nextNumber = (await receiptOf(next.paymentId))!.receiptNumber;
    expect(Number(nextNumber.slice(5))).toBeGreaterThan(
      Number(partly.receiptNumber.slice(5)),
    );
  });

  it("only fees.read sees a receipt, in the person's branches and institute", async () => {
    const north = await enrol(owner, ids.pNorthSchool);
    const { paymentId } = await record(north.accountId);
    expect(await receiptOf(paymentId, principal)).not.toBeNull();
    await expect(receiptOf(paymentId, teacher)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    expect(await receiptOf(paymentId, collectorSouth)).toBeNull();
    expect(await receiptOf(paymentId, ownerBeta)).toBeNull();
    expect(await receiptOf("nope")).toBeNull();
    await expect(
      ensureReceipt(handle.db, principal, paymentId),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      ensureReceipt(handle.db, ownerBeta, paymentId),
    ).rejects.toBeInstanceOf(FinanceNotFoundError);
  });
});

describe("what the database refuses (18A.1)", () => {
  it("a second receipt, a reused number, wrong copies, a payment or allocation without its receipt, and edits", async () => {
    const one = await enrol(owner, ids.pNorthSchool);
    const other = await enrol(owner, ids.pNorthSchool);
    const a = await invoice(one.accountId);
    const p1 = await record(one.accountId, { amount: "1000" });
    const p2 = await record(other.accountId, { amount: "1000" });
    await allocate(p1.paymentId, [{ invoiceId: a, amount: "100" }]);
    const r1 = (await receiptOf(p1.paymentId))!;
    const insertReceipt = (
      paymentId: string,
      number: string,
      amount = 100000,
    ) =>
      sql(
        "insert into receipts (tenant_id, payment_id, branch_id, receipt_number, amount_paise) values ($1, $2, $3, $4, $5)",
        [ids.alpha, paymentId, ids.north, number, amount],
      );
    await expect(insertReceipt(p1.paymentId, "X-1")).rejects.toThrow(
      /receipts_payment_key/,
    );
    await expect(
      handle.pool.query(
        "insert into receipts (tenant_id, payment_id, branch_id, receipt_number, amount_paise) select tenant_id, id, branch_id, $2, amount_paise from payments where id = $1",
        [p2.paymentId, r1.receiptNumber],
      ),
    ).rejects.toThrow(/receipts_number_key|receipts_payment_key/);
    await expect(
      sql(
        "insert into receipts (tenant_id, payment_id, branch_id, receipt_number, amount_paise) values ($1, $2, $3, 'X-2', 1)",
        [ids.alpha, randomUUID(), ids.north],
      ),
    ).rejects.toThrow(/receipts_payment_fk/);
    // A payment inserted on raw SQL without a receipt cannot commit.
    await expect(
      sql(
        "insert into payments (tenant_id, fee_account_id, branch_id, student_id, method, amount_paise, received_on, idempotency_key, collected_by_user_id) values ($1, $2, $3, $4, 'cash', 100, $5, $6, $7)",
        [
          ids.alpha,
          one.accountId,
          ids.north,
          one.studentId,
          today,
          randomUUID(),
          owner.userId,
        ],
      ),
    ).rejects.toThrow(/payments_have_receipt|committed with its receipt/);
    // A line must copy its own payment's allocation and amount.
    const [allocation] = await sql<{ id: string }>(
      "select id from payment_allocations where payment_id = $1",
      [p1.paymentId],
    );
    await expect(
      sql(
        "insert into receipt_lines (tenant_id, receipt_id, payment_id, allocation_id, amount_paise) values ($1, $2, $3, $4, 1)",
        [ids.alpha, r1.id, p1.paymentId, allocation!.id],
      ),
    ).rejects.toThrow(
      /receipt_lines_allocation_fk|receipt_lines_allocation_key/,
    );
    // An allocation inserted on raw SQL without its receipt line cannot commit.
    await expect(
      handle.pool.query(
        "insert into payment_allocations (tenant_id, payment_id, invoice_id, fee_account_id, period_month, amount_paise, idempotency_key, allocated_by_user_id) select tenant_id, $1, id, fee_account_id, period_month, 1, $3, $4 from fee_invoices where id = $2",
        [p1.paymentId, a, randomUUID(), owner.userId],
      ),
    ).rejects.toThrow(
      /payment_allocations_have_receipt_line|committed with its receipt line/,
    );
    for (const table of ["receipts", "receipt_lines"]) {
      await expect(
        sql(`update ${table} set created_at = created_at`),
        table,
      ).rejects.toThrow(/never change/);
      await expect(sql(`delete from ${table}`), table).rejects.toThrow(
        /never change|never deleted/,
      );
    }
  });
});

describe("receipt download (18A.2)", () => {
  const institute = {
    name: "Test Institute",
    details: ["1 Test Road"],
    timeZone: "Asia/Kolkata",
  };
  const rowCounts = async () =>
    (
      await sql<{ table_name: string; n: string }>(
        `select table_name, (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I', table_name), false, true, '')))[1]::text as n
         from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' and table_name <> 'audit_logs' order by 1`,
      )
    ).map((r) => `${r.table_name}=${r.n}`);
  const downloads = async (paymentId: string) =>
    Number(
      (
        await sql<{ n: string }>(
          "select count(*) as n from audit_logs where action = 'receipt.downloaded' and resource_id = $1",
          [paymentId],
        )
      )[0]!.n,
    );

  it("builds the PDF only from stored rows, audits every download and stores nothing else", async () => {
    const { accountId } = await enrol(
      owner,
      ids.pNorthSchool,
      undefined,
      "आरव शर्मा",
    );
    const a = await invoice(accountId);
    const { paymentId } = await record(accountId, {
      amount: "2500.50",
      method: "upi",
      reference: "UPI-4242",
    });
    await allocate(paymentId, [{ invoiceId: a, amount: "2000" }]);
    const stored = (await receiptOf(paymentId))!;
    const now = new Date("2026-12-11T08:00:00Z");
    const document = receiptDocument(stored, institute, now);
    expect(document.fields).toEqual(
      expect.arrayContaining([
        ["Receipt number", stored.receiptNumber],
        ["Reference", "UPI-4242"],
        ["Method", "UPI"],
      ]),
    );
    expect(document.fields.find(([label]) => label === "Student")![1]).toMatch(
      /^आरव शर्मा( \(.+\))?$/,
    );
    expect(document.totals).toEqual([
      ["Amount received", "₹2,500.50"],
      ["Applied to invoices", "₹2,000.00"],
      ["Not yet applied", "₹500.50"],
      ["Balance after this payment", "₹1,000.00"],
    ]);
    expect(document.voidNotice).toBeNull();

    const before = await rowCounts();
    const file = (await downloadReceipt(
      handle.db,
      principal,
      paymentId,
      institute,
      now,
    ))!;
    expect(file.fileName).toBe(`${stored.receiptNumber}.pdf`);
    expect(file.bytes.subarray(0, 5).toString()).toBe("%PDF-");
    const again = (await downloadReceipt(
      handle.db,
      accountant,
      paymentId,
      institute,
      now,
    ))!;
    expect(again.bytes.equals(file.bytes)).toBe(true);
    expect(await rowCounts()).toEqual(before);
    expect(await downloads(paymentId)).toBe(2);
    const [entry] = await sql<{ actor_user_id: string; new_values: unknown }>(
      "select actor_user_id, new_values from audit_logs where action = 'receipt.downloaded' and resource_id = $1 order by created_at limit 1",
      [paymentId],
    );
    expect(entry!.actor_user_id).toBe(principal.userId);
    expect(entry!.new_values).toMatchObject({
      receiptNumber: stored.receiptNumber,
      status: "issued",
    });
  });

  it("a reversed payment's receipt still downloads, marked void", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const { paymentId } = await record(accountId);
    await reverse(paymentId);
    const stored = (await receiptOf(paymentId))!;
    expect(receiptDocument(stored, institute, new Date()).voidNotice).toMatch(
      /VOID/,
    );
    expect(
      await downloadReceipt(handle.db, owner, paymentId, institute),
    ).not.toBeNull();
    const [entry] = await sql<{ new_values: { status: string } }>(
      "select new_values from audit_logs where action = 'receipt.downloaded' and resource_id = $1",
      [paymentId],
    );
    expect(entry!.new_values.status).toBe("void");
  });

  it("is denied without fees.read, outside the person's branches or institute, and for unknown ids, with no audit row", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const { paymentId } = await record(accountId);
    await expect(
      downloadReceipt(handle.db, teacher, paymentId, institute),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    expect(
      await downloadReceipt(handle.db, collectorSouth, paymentId, institute),
    ).toBeNull();
    expect(
      await downloadReceipt(handle.db, ownerBeta, paymentId, institute),
    ).toBeNull();
    expect(
      await downloadReceipt(handle.db, owner, randomUUID(), institute),
    ).toBeNull();
    expect(
      await downloadReceipt(handle.db, owner, "../etc/passwd", institute),
    ).toBeNull();
    expect(await downloads(paymentId)).toBe(0);
  });
});

describe("finance reports (18B)", () => {
  type Totals = { count: number; totalPaise: number };
  const diff = (after: Totals, before: Totals) => ({
    count: after.count - before.count,
    totalPaise: after.totalPaise - before.totalPaise,
  });
  const rowDiff = (
    after: { rows: ({ key: string } & Totals)[] },
    before: { rows: ({ key: string } & Totals)[] },
  ) =>
    Object.fromEntries(
      after.rows.map((row, i) => [row.key, diff(row, before.rows[i]!)]),
    );

  it("collections by day, month and method match a fixture, leave out reversed payments and reconcile", async () => {
    const d1 = shiftDay(today, -300);
    const d2 = shiftDay(today, -299);
    const range = { from: d1, to: d2 };
    const months = { from: d1.slice(0, 7), to: d2.slice(0, 7) };
    const snapshot = async (context: AccessContext) => ({
      daily: await dailyCollections(handle.db, context, range),
      methods: await collectionsByMethod(handle.db, context, range),
      monthly: await monthlyCollections(handle.db, context, months),
    });
    const before = await snapshot(owner);
    const southBefore = await snapshot(collectorSouth);
    const betaBefore = await snapshot(ownerBeta);

    const north = await enrol(owner, ids.pNorthSchool);
    const south = await enrol(owner, ids.pSouthCoaching);
    await record(north.accountId, { amount: "1000", receivedOn: d1 });
    await record(north.accountId, {
      amount: "250.50",
      method: "upi",
      reference: "UPI-REPORT-1",
      receivedOn: d1,
    });
    await record(north.accountId, {
      amount: "400",
      method: "bank_transfer",
      reference: "NEFT-REPORT-1",
      receivedOn: d2,
    });
    await record(south.accountId, { amount: "700", receivedOn: d1 });
    const wrong = await record(north.accountId, {
      amount: "999",
      receivedOn: d2,
    });
    await reverse(wrong.paymentId);

    const after = await snapshot(owner);
    expect(after.daily.range).toEqual(range);
    expect(after.daily.timeZone).toBe("Asia/Kolkata");
    expect(after.daily.rows.map((r) => r.key)).toEqual([d1, d2]);
    expect(rowDiff(after.daily, before.daily)).toEqual({
      [d1]: { count: 3, totalPaise: 195050 },
      [d2]: { count: 1, totalPaise: 40000 },
    });
    expect(diff(after.daily.total, before.daily.total)).toEqual({
      count: 4,
      totalPaise: 235050,
    });
    expect(diff(after.daily.reversed, before.daily.reversed)).toEqual({
      count: 1,
      totalPaise: 99900,
    });
    expect(rowDiff(after.methods, before.methods)).toEqual({
      cash: { count: 2, totalPaise: 170000 },
      upi: { count: 1, totalPaise: 25050 },
      bank_transfer: { count: 1, totalPaise: 40000 },
      // Phase 49: payments through the gateway have their own row (none here).
      online: { count: 0, totalPaise: 0 },
    });
    // The three reports agree with each other, and each total is the sum of its rows.
    for (const report of [after.daily, after.methods, after.monthly]) {
      expect(report.total).toEqual(
        report.rows.reduce(
          (sum, r) => ({
            count: sum.count + r.count,
            totalPaise: sum.totalPaise + r.totalPaise,
          }),
          { count: 0, totalPaise: 0 },
        ),
      );
    }
    expect(after.methods.total).toEqual(after.daily.total);
    expect(diff(after.monthly.total, before.monthly.total)).toEqual({
      count: 4,
      totalPaise: 235050,
    });

    // A person limited to the south branch sees only its payment; another institute sees nothing.
    const southAfter = await snapshot(collectorSouth);
    expect(rowDiff(southAfter.daily, southBefore.daily)).toEqual({
      [d1]: { count: 1, totalPaise: 70000 },
      [d2]: { count: 0, totalPaise: 0 },
    });
    expect(diff(southAfter.daily.reversed, southBefore.daily.reversed)).toEqual(
      { count: 0, totalPaise: 0 },
    );
    expect(await snapshot(ownerBeta)).toEqual(betaBefore);
    await expect(
      dailyCollections(handle.db, teacher, range),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("outstanding by branch and program follows invoices, allocations, cancellations and reversals", async () => {
    const report = (context: AccessContext = owner) =>
      outstandingByBranchProgram(handle.db, context);
    const northSchool = (r: Awaited<ReturnType<typeof report>>) =>
      r.rows.find(
        (row) => row.branchId === ids.north && row.programName === "School",
      ) ?? {
        openInvoices: 0,
        billedPaise: 0,
        paidPaise: 0,
        outstandingPaise: 0,
        overduePaise: 0,
      };
    const change = (
      after: Awaited<ReturnType<typeof report>>,
      before: Awaited<ReturnType<typeof report>>,
    ) => {
      const a = northSchool(after);
      const b = northSchool(before);
      return {
        openInvoices: a.openInvoices - b.openInvoices,
        billedPaise: a.billedPaise - b.billedPaise,
        paidPaise: a.paidPaise - b.paidPaise,
        outstandingPaise: a.outstandingPaise - b.outstandingPaise,
        overduePaise: a.overduePaise - b.overduePaise,
      };
    };
    const start = await report();
    expect(start.asOf).toBe(today);

    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const invoiceId = await invoice(accountId);
    const billed = (await getFeeInvoice(handle.db, owner, invoiceId))!;
    const late = billed.dueOn < today ? 1 : 0;
    const { paymentId } = await record(accountId, { amount: "100" });
    await allocate(paymentId, [{ invoiceId, amount: "100" }]);
    const cancelled = await invoice(accountId, shift(current, 1));
    await cancelFeeInvoice(handle.db, accountant, {
      invoiceId: cancelled,
      reason: "billed by mistake",
    });

    const paidSome = await report();
    expect(change(paidSome, start)).toEqual({
      openInvoices: 1,
      billedPaise: billed.totalPaise,
      paidPaise: 10000,
      outstandingPaise: billed.totalPaise - 10000,
      overduePaise: late * (billed.totalPaise - 10000),
    });
    const [allocation] = await listAllocationsForPayment(
      handle.db,
      owner,
      paymentId,
    );
    await reverseAllocation(allocation!.id);
    expect(change(await report(), start)).toMatchObject({
      paidPaise: 0,
      outstandingPaise: billed.totalPaise,
    });

    const all = await report();
    expect(all.total.outstandingPaise).toBe(
      all.rows.reduce((sum, r) => sum + r.outstandingPaise, 0),
    );
    for (const row of all.rows) {
      expect(row.outstandingPaise).toBe(row.billedPaise - row.paidPaise);
    }
    await invoice((await enrol(owner, ids.pSouthCoaching)).accountId);
    const south = await report(collectorSouth);
    expect(south.rows.length).toBeGreaterThan(0);
    expect(south.rows.every((row) => row.branchId === ids.south)).toBe(true);
    expect((await report(ownerBeta)).rows).toEqual([]);
    await expect(report(teacher)).rejects.toBeInstanceOf(AccessDeniedError);
  });
});

describe("parent portal child access (19A.2)", () => {
  let portalCount = 0;
  /** A guardian with portal access; returns its id and the signed-in parent's access context. */
  async function parent() {
    const { id: guardianId } = await createGuardian(handle.db, owner, {
      fullName: `Portal Parent ${++portalCount}`,
      phone: "90000 12345",
    });
    return { guardianId, context: null as AccessContext | null };
  }
  async function linkTo(
    guardianId: string,
    studentId: string,
    options: { verified?: boolean; areas?: ("fees" | "attendance")[] } = {},
  ) {
    const { id } = await linkGuardian(handle.db, owner, {
      studentId,
      guardianId,
      details: {
        relationshipType: "mother",
        isPrimaryContact: false,
        mayReceiveMessages: false,
        permittedAccess: options.areas ?? ["fees", "attendance"],
      },
    });
    if (options.verified !== false) {
      await verifyLink(handle.db, owner, id, "in_person");
    }
    return id;
  }
  async function signInAs(guardianId: string) {
    const email = `portal.parent.${++portalCount}@example.in`;
    await createGuardianPortalAccess(
      handle.db,
      owner,
      {
        findOrCreateUser: async () => ({
          id: await makeUser(email),
          created: true,
        }),
        sendSetupLink: async () => {},
      },
      guardianId,
      { email },
    );
    const [user] = await sql<{ id: string }>(
      "select id from users where email = $1",
      [email],
    );
    return contextOf(user!.id, ids.alpha);
  }
  const names = async (context: AccessContext) =>
    (await listMyChildren(handle.db, context)).map((c) => c.studentId).sort();

  it("guardian A sees only A's verified children; B's child, unverified, revoked, unknown and malformed ids all give null", async () => {
    const a1 = await enrol(owner, ids.pNorthSchool);
    const a2 = await enrol(owner, ids.pNorthSchool);
    const b1 = await enrol(owner, ids.pNorthSchool);
    const shared = await enrol(owner, ids.pNorthSchool);
    const unverified = await enrol(owner, ids.pNorthSchool);
    const revoked = await enrol(owner, ids.pNorthSchool);
    const A = await parent();
    const B = await parent();
    await linkTo(A.guardianId, a1.studentId);
    await linkTo(A.guardianId, a2.studentId, { areas: ["attendance"] });
    await linkTo(A.guardianId, shared.studentId);
    await linkTo(A.guardianId, unverified.studentId, { verified: false });
    const revokedLink = await linkTo(A.guardianId, revoked.studentId);
    // A student must keep one guardian with access, so a second verified guardian is linked first.
    await linkTo((await parent()).guardianId, revoked.studentId);
    await revokeLink(handle.db, owner, revokedLink, "not their guardian");
    await linkTo(B.guardianId, b1.studentId);
    await linkTo(B.guardianId, shared.studentId);
    const ctxA = await signInAs(A.guardianId);
    const ctxB = await signInAs(B.guardianId);

    expect(await names(ctxA)).toEqual(
      [a1.studentId, a2.studentId, shared.studentId].sort(),
    );
    expect(await names(ctxB)).toEqual([b1.studentId, shared.studentId].sort());
    for (const id of [
      b1.studentId,
      unverified.studentId,
      revoked.studentId,
      randomUUID(),
      "not-an-id",
      "",
    ]) {
      expect(await getMyChild(handle.db, ctxA, id), id).toBeNull();
      expect(await getMyChildFees(handle.db, ctxA, id), id).toBeNull();
    }
    expect(await getMyChild(handle.db, ctxB, a1.studentId)).toBeNull();
    expect(
      (await getMyChild(handle.db, ctxB, shared.studentId))?.studentId,
    ).toBe(shared.studentId);
    // A link without "fees" shows the child but not the fees.
    expect(await getMyChild(handle.db, ctxA, a2.studentId)).not.toBeNull();
    expect(await getMyChildFees(handle.db, ctxA, a2.studentId)).toBeNull();
    // Staff are not guardians: the owner (who holds every permission) sees no children; a teacher is refused.
    expect(await listMyChildren(handle.db, owner)).toEqual([]);
    expect(await getMyChild(handle.db, owner, a1.studentId)).toBeNull();
    await expect(listMyChildren(handle.db, teacher)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    // Another institute's parent context sees nothing here.
    expect(await getMyChild(handle.db, ownerBeta, a1.studentId)).toBeNull();

    // Revoking the link removes the child at once; removing portal access empties even a stale context.
    const [aLink] = await sql<{ id: string }>(
      "select id from student_guardians where guardian_id = $1 and student_id = $2",
      [A.guardianId, a1.studentId],
    );
    await linkTo((await parent()).guardianId, a1.studentId);
    await revokeLink(handle.db, owner, aLink!.id, "custody changed");
    expect(await getMyChild(handle.db, ctxA, a1.studentId)).toBeNull();
    await revokeGuardianPortalAccess(handle.db, owner, B.guardianId);
    expect(await listMyChildren(handle.db, ctxB)).toEqual([]);
    expect(await getMyChild(handle.db, ctxB, shared.studentId)).toBeNull();
  });

  it("fees follow the ledger, and enrollments hidden from guardians disappear with their fees", async () => {
    const school = await enrol(owner, ids.pNorthSchool);
    const coaching = await enrol(owner, ids.pSouthCoaching, school.studentId);
    const P = await parent();
    await linkTo(P.guardianId, school.studentId);
    const ctx = await signInAs(P.guardianId);

    const inv = await invoice(school.accountId);
    const billed = (await getFeeInvoice(handle.db, owner, inv))!;
    const cancelledInv = await invoice(school.accountId, shift(current, 1));
    await cancelFeeInvoice(handle.db, accountant, {
      invoiceId: cancelledInv,
      reason: "billed by mistake",
    });
    await invoice(coaching.accountId);
    const { paymentId } = await record(school.accountId, { amount: "300" });
    await allocate(paymentId, [{ invoiceId: inv, amount: "200" }]);
    const second = await record(school.accountId, { amount: "100" });
    await allocate(second.paymentId, [{ invoiceId: inv, amount: "100" }]);
    await reverse(second.paymentId);

    const fees = (await getMyChildFees(handle.db, ctx, school.studentId))!;
    expect(fees.asOf).toBe(today);
    const schoolFees = fees.enrollments.find(
      (e) => e.enrollmentId === school.enrollmentId,
    )!;
    expect(schoolFees.invoices).toHaveLength(1);
    expect(schoolFees.invoices[0]).toMatchObject({
      invoiceNumber: billed.invoiceNumber,
      totalPaise: billed.totalPaise,
      paidPaise: 20000,
      outstandingPaise: billed.totalPaise - 20000,
      overdue: billed.dueOn < today,
    });
    expect(schoolFees.outstandingPaise).toBe(billed.totalPaise - 20000);
    expect(fees.enrollments.map((e) => e.enrollmentId).sort()).toEqual(
      [school.enrollmentId, coaching.enrollmentId].sort(),
    );

    await expect(
      setEnrollmentGuardianVisibility(
        handle.db,
        collectorSouth,
        coaching.enrollmentId,
        false,
      ),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    expect(
      await setEnrollmentGuardianVisibility(
        handle.db,
        owner,
        coaching.enrollmentId,
        false,
      ),
    ).toEqual({ changed: true });
    const child = (await getMyChild(handle.db, ctx, school.studentId))!;
    expect(child.enrollments.map((e) => e.enrollmentId)).toEqual([
      school.enrollmentId,
    ]);
    const hidden = (await getMyChildFees(handle.db, ctx, school.studentId))!;
    expect(hidden.enrollments.map((e) => e.enrollmentId)).toEqual([
      school.enrollmentId,
    ]);
    const [audit] = await sql(
      "select 1 from audit_logs where action = 'enrollment.guardian_visibility_changed' and resource_id = $1",
      [coaching.enrollmentId],
    );
    expect(audit).toBeDefined();
  });

  it("receipts (19B): a parent downloads only their own child's receipts, audited; everything else is null", async () => {
    const institute = {
      name: "Test Institute",
      details: [],
      timeZone: "Asia/Kolkata",
    };
    const mine = await enrol(owner, ids.pNorthSchool);
    const hiddenProgram = await enrol(
      owner,
      ids.pSouthCoaching,
      mine.studentId,
    );
    const feesOff = await enrol(owner, ids.pNorthSchool);
    const theirs = await enrol(owner, ids.pNorthSchool);
    const A = await parent();
    const B = await parent();
    await linkTo(A.guardianId, mine.studentId);
    await linkTo(A.guardianId, feesOff.studentId, { areas: ["attendance"] });
    await linkTo(B.guardianId, theirs.studentId);
    const ctxA = await signInAs(A.guardianId);
    const ctxB = await signInAs(B.guardianId);

    const paid = await record(mine.accountId, { amount: "500" });
    const reversedPay = await record(mine.accountId, { amount: "50" });
    await reverse(reversedPay.paymentId);
    const hiddenPay = await record(hiddenProgram.accountId, { amount: "70" });
    await setEnrollmentGuardianVisibility(
      handle.db,
      owner,
      hiddenProgram.enrollmentId,
      false,
    );
    const offPay = await record(feesOff.accountId, { amount: "80" });
    const theirPay = await record(theirs.accountId, { amount: "90" });

    const list = (await listMyChildReceipts(handle.db, ctxA, mine.studentId))!;
    expect(list.map((r) => [r.paymentId, r.void]).sort()).toEqual(
      [
        [paid.paymentId, false],
        [reversedPay.paymentId, true],
      ].sort(),
    );
    expect(
      await listMyChildReceipts(handle.db, ctxA, feesOff.studentId),
    ).toBeNull();

    const downloads = async (paymentId: string) =>
      Number(
        (
          await sql<{ n: string }>(
            "select count(*) as n from audit_logs where action = 'receipt.downloaded' and resource_id = $1",
            [paymentId],
          )
        )[0]!.n,
      );
    const file = (await downloadMyChildReceipt(
      handle.db,
      ctxA,
      mine.studentId,
      paid.paymentId,
      institute,
    ))!;
    expect(file.bytes.subarray(0, 5).toString()).toBe("%PDF-");
    const [entry] = await sql<{
      actor_user_id: string;
      new_values: Record<string, string>;
    }>(
      "select actor_user_id, new_values from audit_logs where action = 'receipt.downloaded' and resource_id = $1",
      [paid.paymentId],
    );
    expect(entry!.actor_user_id).toBe(ctxA.userId);
    expect(entry!.new_values).toMatchObject({
      portal: "parent",
      studentId: mine.studentId,
    });
    expect(
      await downloadMyChildReceipt(
        handle.db,
        ctxA,
        mine.studentId,
        reversedPay.paymentId,
        institute,
      ),
    ).not.toBeNull();

    // Every refusal is the same null, and writes no audit row.
    const refused: [AccessContext, string, string][] = [
      [ctxA, mine.studentId, theirPay.paymentId],
      [ctxA, theirs.studentId, theirPay.paymentId],
      [ctxB, mine.studentId, paid.paymentId],
      [ctxB, theirs.studentId, paid.paymentId],
      [ctxA, mine.studentId, hiddenPay.paymentId],
      [ctxA, hiddenProgram.studentId, hiddenPay.paymentId],
      [ctxA, feesOff.studentId, offPay.paymentId],
      [ctxA, mine.studentId, randomUUID()],
      [ctxA, mine.studentId, "not-an-id"],
      [owner, mine.studentId, paid.paymentId],
    ];
    for (const [context, studentId, paymentId] of refused) {
      expect(
        await downloadMyChildReceipt(
          handle.db,
          context,
          studentId,
          paymentId,
          institute,
        ),
        `${studentId} ${paymentId}`,
      ).toBeNull();
    }
    for (const id of [
      theirPay.paymentId,
      hiddenPay.paymentId,
      offPay.paymentId,
    ]) {
      expect(await downloads(id)).toBe(0);
    }
    expect(await downloads(paid.paymentId)).toBe(1);
    // A teacher (no parent portal) is refused outright.
    await expect(
      downloadMyChildReceipt(
        handle.db,
        teacher,
        mine.studentId,
        paid.paymentId,
        institute,
      ),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });
});
