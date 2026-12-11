import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { createDb, type DbHandle } from "@/lib/db";
import { confirmNewStudent } from "@/modules/admissions/application-duplicates";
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
  FinanceNotFoundError,
  IdempotencyKeyReusedError,
  PaymentDateInvalidError,
  createFeeHead,
  createFeeStructure,
  generateFeeInvoice,
  getFeeAccountBalance,
  getPaymentRecord,
  listPaymentRecords,
  recordPayment,
  type RecordPaymentInput,
} from "@/modules/finance";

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
) {
  const { id } = await createApplication(handle.db, context, {
    applicantName: `Payment Child ${++child}`,
    dateOfBirth: "2014-06-30",
    guardianName: `Payment Guardian ${child}`,
    guardianPhone: "90000 12345",
  });
  if (existingStudentId) {
    await sql(
      "update admission_applications set student_id = $2, duplicate_review_status = 'linked' where id = $1",
      [id, existingStudentId],
    ).catch(async () => confirmNewStudent(handle.db, context, id));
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
  await admin.query(`CREATE DATABASE "${testDbName}"`);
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
