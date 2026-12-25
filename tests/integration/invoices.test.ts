import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import {
  assignEnrollmentToBatch,
  createBatch,
  createCourse,
} from "@/modules/academics-coaching";
import {
  createAcademicYear,
  createSchoolClass,
  createSchoolSection,
  placeEnrollmentInSection,
  promoteSection,
} from "@/modules/academics-school";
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
import { setEnrollmentStatus } from "@/modules/students/enrollments";
import { ZodError } from "zod";
import {
  FeeAccountInactiveError,
  FeePeriodInvalidError,
  FeeStructureConflictError,
  FinanceNotFoundError,
  cancelFeeInvoice,
  createFeeHead,
  createFeeStructure,
  generateFeeInvoice,
  getFeeAccount,
  getFeeAccountBalance,
  getFeeInvoice,
  listFeeInvoices,
  listFeeInvoicesForAccount,
  updateFeeStructure,
} from "@/modules/finance";
import { templateClause } from "./template-db";

/**
 * Phase 16A acceptance tests on a real, throwaway PostgreSQL database: invoice generation per fee account and month,
 * idempotency and numbering under parallel calls, which structures apply, whole paise, balance, isolation, and what
 * the database refuses. Months are relative to the current month in the institute's time zone, so the suite does not
 * depend on the date it runs.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_inv_${process.pid}_${Date.now()}`;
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
let accountant: AccessContext; // fees.read + fees.manage, every branch
let accountantSouth: AccessContext; // tenant-made role with fees.read + fees.manage, limited to south
let principal: AccessContext; // fees.read only
let teacher: AccessContext; // no fee permission
let current = ""; // this month, YYYY-MM, in the institute's time zone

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

let child = 0;
async function enrol(context: AccessContext, pairId: string) {
  const { id } = await createApplication(handle.db, context, {
    applicantName: `Invoice Child ${++child}`,
    dateOfBirth: "2014-06-30",
    guardianName: `Invoice Guardian ${child}`,
    guardianPhone: "90000 12345",
  });
  await confirmNewStudent(handle.db, context, id);
  await selectBranchProgram(handle.db, context, id, pairId);
  await submitApplication(handle.db, context, id);
  await approveApplication(handle.db, context, id);
  const { enrollmentId } = await activateApplication(handle.db, context, id);
  const [account] = await sql<{ id: string }>(
    "select id from fee_accounts where enrollment_id = $1",
    [enrollmentId],
  );
  return { enrollmentId, accountId: account!.id };
}
const structure = (extra: Record<string, unknown>) => ({
  feeHeadId: ids.tuition!,
  branchProgramId: ids.pNorthSchool!,
  name: `Structure ${++child}`,
  amount: "1000",
  scheduleKind: "recurring" as const,
  intervalMonths: 1,
  ...extra,
});
const generate = (accountId: string, period?: string, context = accountant) =>
  generateFeeInvoice(handle.db, context, {
    feeAccountId: accountId,
    ...(period ? { period } : {}),
  });
const invoicesOf = async (accountId: string) =>
  Number(
    (
      await sql<{ n: string }>(
        "select count(*) as n from fee_invoices where fee_account_id = $1",
        [accountId],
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
  handle = createDb(testUrl, { max: 12 });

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
  const [now] = await sql<{ p: string }>(
    "select to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM') as p",
  );
  current = now!.p;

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

  // A year that starts this month, so recurring-with-year structures are anchored here.
  const yearEnd = `${shift(current, 12)}-01`;
  ids.year = (
    await createAcademicYear(handle.db, owner, {
      name: "Invoice year",
      startsOn: `${current}-01`,
      endsOn: (
        await sql<{ d: string }>("select (($1::date) - 1)::text as d", [
          yearEnd,
        ])
      )[0]!.d,
    })
  ).id;
  ids.class5 = (
    await createSchoolClass(handle.db, owner, {
      branchProgramId: ids.pNorthSchool,
      name: "Class 5",
    })
  ).id;
  ids.class6 = (
    await createSchoolClass(handle.db, owner, {
      branchProgramId: ids.pNorthSchool,
      name: "Class 6",
    })
  ).id;
  ids.section5 = (
    await createSchoolSection(handle.db, owner, {
      classId: ids.class5,
      academicYearId: ids.year,
      name: "A",
    })
  ).id;
  ids.section6 = (
    await createSchoolSection(handle.db, owner, {
      classId: ids.class6,
      academicYearId: ids.year,
      name: "A",
    })
  ).id;
  ids.courseA = (
    await createCourse(handle.db, owner, {
      branchProgramId: ids.pSouthCoaching,
      name: "Course A",
    })
  ).id;
  ids.courseB = (
    await createCourse(handle.db, owner, {
      branchProgramId: ids.pSouthCoaching,
      name: "Course B",
    })
  ).id;
  const slot = { weekday: 1, startsAt: "09:00", endsAt: "10:00" };
  ids.batchA = (
    await createBatch(handle.db, owner, {
      courseId: ids.courseA,
      name: "Batch A",
      slots: [slot],
    })
  ).id;
  ids.batchB = (
    await createBatch(handle.db, owner, {
      courseId: ids.courseB,
      name: "Batch B",
      slots: [slot],
    })
  ).id;

  ids.tuition = (await createFeeHead(handle.db, owner, { name: "Tuition" })).id;
  ids.admission = (
    await createFeeHead(handle.db, owner, { name: "Admission" })
  ).id;
  ids.exam = (await createFeeHead(handle.db, owner, { name: "Exam" })).id;
  // School pair: three tuition structures of rising specificity, a one-time admission, a quarterly exam fee.
  await createFeeStructure(
    handle.db,
    owner,
    structure({ name: "Tuition, everyone", amount: "1000" }),
  );
  ids.tuition5 = (
    await createFeeStructure(
      handle.db,
      owner,
      structure({
        name: "Tuition, class 5",
        amount: "1,500",
        classId: ids.class5,
        dueDay: 10,
      }),
    )
  ).id;
  await createFeeStructure(
    handle.db,
    owner,
    structure({
      name: "Tuition, class 6 this year",
      amount: "2000",
      classId: ids.class6,
      academicYearId: ids.year,
      dueDay: 10,
    }),
  );
  await createFeeStructure(
    handle.db,
    owner,
    structure({
      feeHeadId: ids.admission,
      name: "Admission",
      amount: "2500",
      scheduleKind: "one_time",
      intervalMonths: undefined,
    }),
  );
  await createFeeStructure(
    handle.db,
    owner,
    structure({
      feeHeadId: ids.exam,
      name: "Exams",
      amount: "500.25",
      intervalMonths: 3,
      academicYearId: ids.year,
      dueDay: 5,
    }),
  );
  // Coaching pair: tuition per course only.
  await createFeeStructure(
    handle.db,
    owner,
    structure({
      branchProgramId: ids.pSouthCoaching,
      courseId: ids.courseA,
      name: "Course A tuition",
      amount: "3000",
    }),
  );
  await createFeeStructure(
    handle.db,
    owner,
    structure({
      branchProgramId: ids.pSouthCoaching,
      courseId: ids.courseB,
      name: "Course B tuition",
      amount: "3500",
    }),
  );
  const betaHead = (
    await createFeeHead(handle.db, ownerBeta, { name: "Tuition" })
  ).id;
  await createFeeStructure(handle.db, ownerBeta, {
    feeHeadId: betaHead,
    branchProgramId: ids.pBeta,
    name: "Beta tuition",
    amount: "700",
    scheduleKind: "recurring",
    intervalMonths: 1,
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
    "insert into roles (tenant_id, key, name) values ($1, 'fee_clerk', 'Fee clerk') returning id",
    [ids.alpha],
  );
  await sql(
    "insert into role_permissions (tenant_id, role_id, permission_id) select $1, $2, id from permissions where key in ('fees.read', 'fees.manage')",
    [ids.alpha, role!.id],
  );
  const clerkId = await member(ids.alpha, "clerk@example.in", "fee_clerk");
  await setBranchScopeUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: clerkId, branchIds: [ids.south] },
    script,
  );
  accountant = await contextOf(accountantId, ids.alpha);
  accountantSouth = await contextOf(clerkId, ids.alpha);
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

describe("generating an invoice (16A)", () => {
  it("prices each head from the most specific structure, copies names and amounts, and dates it in the institute's month", async () => {
    const { enrollmentId, accountId } = await enrol(owner, ids.pNorthSchool);
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId,
      sectionId: ids.section5,
    });
    const first = await generate(accountId);
    expect(first.status).toBe("created");
    if (first.status !== "created") return;
    expect(first.invoiceNumber).toMatch(/^INV-\d{6}$/);
    const invoice = (await getFeeInvoice(
      handle.db,
      accountant,
      first.invoiceId,
    ))!;
    expect(invoice.period).toBe(current);
    expect(invoice.dueOn).toBe(`${current}-01`);
    expect(
      invoice.items.map((i) => [i.description, i.amountPaise, i.dueOn]),
    ).toEqual([
      ["Admission", 250000, `${current}-01`],
      ["Exams", 50025, `${current}-05`],
      ["Tuition, class 5", 150000, `${current}-10`],
    ]);
    expect(invoice.totalPaise).toBe(450025);

    // Moved to class 6 during this month: this month stays class 5, next month is class 6 (with its year).
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId,
      sectionId: ids.section6,
    });
    const next = await generate(accountId, shift(current, 1));
    const nextInvoice = (await getFeeInvoice(
      handle.db,
      owner,
      (next as { invoiceId: string }).invoiceId,
    ))!;
    expect(
      nextInvoice.items.map((i) => [i.description, i.amountPaise]),
    ).toEqual([["Tuition, class 6 this year", 200000]]);
    // Quarterly from the year's first month: due again three months on, not two.
    const third = await generate(accountId, shift(current, 2));
    const fourth = await generate(accountId, shift(current, 3));
    expect(
      (await getFeeInvoice(
        handle.db,
        owner,
        (third as { invoiceId: string }).invoiceId,
      ))!.items.map((i) => i.description),
    ).toEqual(["Tuition, class 6 this year"]);
    expect(
      (await getFeeInvoice(
        handle.db,
        owner,
        (fourth as { invoiceId: string }).invoiceId,
      ))!.items.map((i) => i.description),
    ).toEqual(["Exams", "Tuition, class 6 this year"]);

    // Changing a structure later never changes an issued invoice.
    await updateFeeStructure(handle.db, owner, ids.tuition5!, {
      name: "Renamed",
      amount: "9999",
      scheduleKind: "recurring",
      intervalMonths: "1",
    });
    expect(await getFeeInvoice(handle.db, owner, first.invoiceId)).toEqual(
      invoice,
    );

    const balance = await getFeeAccountBalance(handle.db, principal, accountId);
    expect(balance).toEqual({
      adjustedPaise: 0,
      invoicedPaise: 450025 + 200000 * 3 + 50025,
      allocatedPaise: 0,
      balancePaise: 450025 + 200000 * 3 + 50025,
    });
    expect(
      (await listFeeInvoicesForAccount(handle.db, principal, accountId)).map(
        (i) => i.period,
      ),
    ).toEqual([3, 2, 1, 0].map((n) => shift(current, n)));
    const audit = await sql<{ new_values: Record<string, unknown> }>(
      "select new_values from audit_logs where action = 'fee_invoice.generated' and resource_id = $1",
      [first.invoiceId],
    );
    expect(audit[0]!.new_values).toMatchObject({
      period: current,
      items: 3,
      totalPaise: 450025,
    });
  });

  it("a second call for the same month creates nothing and returns the existing invoice", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const first = await generate(accountId);
    const again = await generate(accountId, current);
    expect(again).toEqual({ ...first, status: "existing" });
    expect(await invoicesOf(accountId)).toBe(1);
  });

  it("parallel calls for one account and month create exactly one invoice", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const results = await Promise.all(
      Array.from({ length: 8 }, () => generate(accountId)),
    );
    expect(
      new Set(results.map((r) => (r as { invoiceId: string }).invoiceId)).size,
    ).toBe(1);
    expect(results.filter((r) => r.status === "created")).toHaveLength(1);
    expect(await invoicesOf(accountId)).toBe(1);
  });

  it("parallel calls for different accounts get different, gap-free numbers", async () => {
    const accounts = [];
    for (let i = 0; i < 6; i++)
      accounts.push((await enrol(owner, ids.pNorthSchool)).accountId);
    const [before] = await sql<{ n: number }>(
      "select coalesce(last_number, 0) as n from fee_invoice_counters where tenant_id = $1",
      [ids.alpha],
    );
    const results = await Promise.all(accounts.map((id) => generate(id)));
    const numbers = results.map(
      (r) => (r as { invoiceNumber: string }).invoiceNumber,
    );
    expect(new Set(numbers).size).toBe(6);
    const sequence = numbers
      .map((n) => Number(n.slice(4)))
      .sort((a, b) => a - b);
    expect(sequence).toEqual([1, 2, 3, 4, 5, 6].map((k) => before!.n + k));
  });

  it("refuses two equally specific structures for one head, without using up a number", async () => {
    const { enrollmentId, accountId } = await enrol(owner, ids.pSouthCoaching);
    await assignEnrollmentToBatch(handle.db, owner, {
      enrollmentId,
      batchId: ids.batchA,
    });
    const one = await generate(accountId);
    expect(one.status).toBe("created");
    await assignEnrollmentToBatch(handle.db, owner, {
      enrollmentId,
      batchId: ids.batchB,
    });
    const [before] = await sql<{ n: number }>(
      "select last_number as n from fee_invoice_counters where tenant_id = $1",
      [ids.alpha],
    );
    await expect(generate(accountId, shift(current, 1))).rejects.toBeInstanceOf(
      FeeStructureConflictError,
    );
    const [after] = await sql<{ n: number }>(
      "select last_number as n from fee_invoice_counters where tenant_id = $1",
      [ids.alpha],
    );
    expect(after!.n).toBe(before!.n);
    expect(await invoicesOf(accountId)).toBe(1);
  });

  it("creates nothing when nothing is due", async () => {
    const { accountId } = await enrol(owner, ids.pSouthCoaching); // in no batch: only course structures exist
    expect(await generate(accountId)).toEqual({ status: "nothing_due" });
    expect(await invoicesOf(accountId)).toBe(0);
  });

  it("refuses a month before the enrollment, too far ahead or malformed, and an inactive enrollment", async () => {
    const { enrollmentId, accountId } = await enrol(owner, ids.pNorthSchool);
    for (const [period, reason] of [
      [shift(current, -1), "before_enrollment"],
      [shift(current, 13), "too_far_ahead"],
      ["2026-13", "format"],
    ] as const) {
      await expect(generate(accountId, period)).rejects.toMatchObject({
        reason,
      });
    }
    await expect(
      generate(accountId, shift(current, -1)),
    ).rejects.toBeInstanceOf(FeePeriodInvalidError);
    const issued = await generate(accountId);
    await setEnrollmentStatus(
      handle.db,
      owner,
      enrollmentId,
      "withdrawn",
      "family moved",
    );
    await expect(generate(accountId, shift(current, 1))).rejects.toBeInstanceOf(
      FeeAccountInactiveError,
    );
    expect(await generate(accountId)).toEqual({
      ...issued,
      status: "existing",
    });
  });
});

describe("who generates and sees invoices (16A)", () => {
  it("fees.manage generates; fees.read only reads; a teacher does neither", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    await expect(
      generate(accountId, undefined, principal),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      generate(accountId, undefined, teacher),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    const created = (await generate(accountId)) as { invoiceId: string };
    expect(
      await getFeeInvoice(handle.db, principal, created.invoiceId),
    ).not.toBeNull();
    await expect(
      getFeeInvoice(handle.db, teacher, created.invoiceId),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      getFeeAccountBalance(handle.db, teacher, accountId),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });
  it("branch scope and institutes are respected", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const created = (await generate(accountId)) as { invoiceId: string };
    await expect(
      generate(accountId, shift(current, 1), accountantSouth),
    ).rejects.toBeInstanceOf(FinanceNotFoundError);
    expect(
      await getFeeInvoice(handle.db, accountantSouth, created.invoiceId),
    ).toBeNull();
    expect(
      await getFeeAccountBalance(handle.db, accountantSouth, accountId),
    ).toBeNull();
    await expect(
      generateFeeInvoice(handle.db, ownerBeta, { feeAccountId: accountId }),
    ).rejects.toBeInstanceOf(FinanceNotFoundError);
    expect(
      await getFeeInvoice(handle.db, ownerBeta, created.invoiceId),
    ).toBeNull();
    expect(
      await listFeeInvoicesForAccount(handle.db, ownerBeta, accountId),
    ).toEqual([]);
    // Each institute numbers its own invoices from 1.
    const beta = await enrol(ownerBeta, ids.pBeta);
    const betaInvoice = await generateFeeInvoice(handle.db, ownerBeta, {
      feeAccountId: beta.accountId,
    });
    expect(betaInvoice).toMatchObject({
      status: "created",
      invoiceNumber: "INV-000001",
    });
    await expect(
      generateFeeInvoice(handle.db, owner, { feeAccountId: "not-a-uuid" }),
    ).rejects.toBeInstanceOf(FinanceNotFoundError);
  });
});

describe("what the database refuses (16A)", () => {
  it("changing or deleting invoices and items, a second charge for a head in a month, and fractional or bad amounts", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const { invoiceId } = (await generate(accountId)) as { invoiceId: string };
    await expect(
      sql("update fee_invoices set due_on = due_on where id = $1", [invoiceId]),
    ).rejects.toThrow(/never change/);
    await expect(
      sql("delete from fee_invoices where id = $1", [invoiceId]),
    ).rejects.toThrow(/never deleted/);
    await expect(
      sql(
        "update fee_invoice_items set amount_paise = 1 where invoice_id = $1",
        [invoiceId],
      ),
    ).rejects.toThrow(/never change/);
    await expect(
      sql("delete from fee_invoice_items where invoice_id = $1", [invoiceId]),
    ).rejects.toThrow(/never deleted/);
    const [line] = await sql<Record<string, string>>(
      "select * from fee_invoice_items where invoice_id = $1 limit 1",
      [invoiceId],
    );
    const insert = (over: Record<string, unknown>) =>
      handle.pool.query(
        "insert into fee_invoice_items (tenant_id, invoice_id, fee_account_id, period_month, fee_head_id, fee_structure_id, description, amount_paise, due_on) values ($1, $2, $3, $4, $5, $6, 'x', $7, $8)",
        [
          ids.alpha,
          invoiceId,
          accountId,
          line!.period_month,
          over.head ?? line!.fee_head_id,
          over.structure ?? line!.fee_structure_id,
          over.amount ?? 100,
          over.due ?? line!.due_on,
        ],
      );
    await expect(insert({})).rejects.toThrow(
      /fee_invoice_items_invoice_head_key/,
    );
    await expect(insert({ amount: "1.5" })).rejects.toThrow(
      /invalid input syntax/,
    );
    for (const amount of [0, -1, 1_000_000_001]) {
      await expect(insert({ amount })).rejects.toThrow(
        /fee_invoice_items_amount_valid/,
      );
    }
    await expect(
      insert({
        head: (await createFeeHead(handle.db, owner, { name: "Unrelated" })).id,
      }),
    ).rejects.toThrow(/fee_invoice_items_structure_fk/);
    await expect(
      handle.pool.query(
        "insert into fee_invoices (tenant_id, fee_account_id, branch_id, invoice_number, period_month, due_on, issued_by_user_id) select tenant_id, id, $2, 'X-1', '2030-01-01', '2030-01-01', $3 from fee_accounts where id = $1",
        [accountId, ids.south, owner.userId],
      ),
    ).rejects.toThrow(/fee_invoices_account_fk/);
    await expect(
      handle.pool.query(
        "insert into fee_invoices (tenant_id, fee_account_id, branch_id, invoice_number, period_month, due_on, issued_by_user_id) select tenant_id, id, branch_id, 'X-2', '2030-01-15', '2030-01-15', $2 from fee_accounts where id = $1",
        [accountId, owner.userId],
      ),
    ).rejects.toThrow(/fee_invoices_period_is_month/);
  });
});

const cancel = (
  invoiceId: string,
  context = accountant,
  reason = "wrong month",
) => cancelFeeInvoice(handle.db, context, { invoiceId, reason });
const rowsOf = (invoiceId: string) =>
  Promise.all([
    sql("select * from fee_invoices where id = $1", [invoiceId]),
    sql("select * from fee_invoice_items where invoice_id = $1 order by id", [
      invoiceId,
    ]),
  ]);

describe("cancelling an invoice by reversal (16B)", () => {
  it("adds a reversal row, leaves the invoice untouched, stops it counting, and a second cancel is a no-op", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const { invoiceId } = (await generate(accountId)) as { invoiceId: string };
    const before = await rowsOf(invoiceId);
    const balanceBefore = await getFeeAccountBalance(
      handle.db,
      owner,
      accountId,
    );
    expect(balanceBefore!.balancePaise).toBeGreaterThan(0);

    expect(await cancel(invoiceId)).toEqual({ status: "cancelled" });
    expect(await cancel(invoiceId, owner, "again")).toEqual({
      status: "already_cancelled",
    });
    expect(await rowsOf(invoiceId)).toEqual(before);
    const rows = await sql<{ reason: string; cancelled_by_user_id: string }>(
      "select reason, cancelled_by_user_id from fee_invoice_cancellations where invoice_id = $1",
      [invoiceId],
    );
    expect(rows).toEqual([
      { reason: "wrong month", cancelled_by_user_id: accountant.userId },
    ]);
    const view = (await getFeeInvoice(handle.db, principal, invoiceId))!;
    expect(view).toMatchObject({
      status: "cancelled",
      outstandingPaise: 0,
      allocatedPaise: 0,
      overdue: false,
      cancellation: { reason: "wrong month", cancelledByName: "accountant" },
    });
    expect(view.totalPaise).toBe(balanceBefore!.invoicedPaise);
    expect(await getFeeAccountBalance(handle.db, owner, accountId)).toEqual({
      adjustedPaise: 0,
      invoicedPaise: 0,
      allocatedPaise: 0,
      balancePaise: 0,
    });
    const audit = await sql<{ new_values: Record<string, unknown> }>(
      "select new_values from audit_logs where action = 'fee_invoice.cancelled' and resource_id = $1",
      [invoiceId],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]!.new_values).toMatchObject({ reason: "wrong month" });
  });

  it("parallel cancels make one reversal row", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const { invoiceId } = (await generate(accountId)) as { invoiceId: string };
    const results = await Promise.all(
      Array.from({ length: 6 }, () => cancel(invoiceId)),
    );
    expect(results.filter((r) => r.status === "cancelled")).toHaveLength(1);
    const [count] = await sql<{ n: string }>(
      "select count(*) as n from fee_invoice_cancellations where invoice_id = $1",
      [invoiceId],
    );
    expect(Number(count!.n)).toBe(1);
  });

  it("a cancelled month can be billed again as a new revision with a new number, one-time fees included", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const first = (await generate(accountId)) as {
      invoiceId: string;
      invoiceNumber: string;
    };
    const firstView = (await getFeeInvoice(handle.db, owner, first.invoiceId))!;
    expect(firstView.items.map((i) => i.description)).toContain("Admission");
    await cancel(first.invoiceId);
    const second = await generate(accountId);
    expect(second.status).toBe("created");
    const secondView = (await getFeeInvoice(
      handle.db,
      owner,
      (second as { invoiceId: string }).invoiceId,
    ))!;
    expect(secondView.revision).toBe(1);
    expect(secondView.invoiceNumber).not.toBe(first.invoiceNumber);
    expect(secondView.items.map((i) => i.description)).toEqual(
      firstView.items.map((i) => i.description),
    );
    expect(await generate(accountId)).toEqual({
      ...second,
      status: "existing",
    });
    // Next month: the one-time fee was charged on the live revision, so it is not charged again.
    const next = (await generate(accountId, shift(current, 1))) as {
      invoiceId: string;
    };
    expect(
      (await getFeeInvoice(handle.db, owner, next.invoiceId))!.items.map(
        (i) => i.description,
      ),
    ).not.toContain("Admission");
    expect(
      (await getFeeAccountBalance(handle.db, owner, accountId))!.invoicedPaise,
    ).toBe(
      secondView.totalPaise +
        (await getFeeInvoice(handle.db, owner, next.invoiceId))!.totalPaise,
    );
    expect(
      (await listFeeInvoicesForAccount(handle.db, owner, accountId)).map(
        (i) => [i.period, i.revision, i.status],
      ),
    ).toEqual([
      [shift(current, 1), 0, "unpaid"],
      [current, 1, "unpaid"],
      [current, 0, "cancelled"],
    ]);
  });

  it("needs fees.manage, the invoice's branch and a reason", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const { invoiceId } = (await generate(accountId)) as { invoiceId: string };
    await expect(cancel(invoiceId, principal)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    await expect(cancel(invoiceId, teacher)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    await expect(cancel(invoiceId, accountantSouth)).rejects.toBeInstanceOf(
      FinanceNotFoundError,
    );
    await expect(cancel(invoiceId, ownerBeta)).rejects.toBeInstanceOf(
      FinanceNotFoundError,
    );
    await expect(cancel("not-a-uuid")).rejects.toBeInstanceOf(
      FinanceNotFoundError,
    );
    for (const reason of ["", "  ", "ab", "x".repeat(501)]) {
      await expect(cancel(invoiceId, owner, reason)).rejects.toBeInstanceOf(
        ZodError,
      );
    }
    expect((await getFeeInvoice(handle.db, owner, invoiceId))!.status).toBe(
      "unpaid",
    );
  });
});

describe("invoice screens' reads (16B)", () => {
  it("lists invoices by month and status in the person's branches, and shows an account only in scope", async () => {
    const north = await enrol(owner, ids.pNorthSchool);
    const south = await enrol(owner, ids.pSouthCoaching);
    await assignEnrollmentToBatch(handle.db, owner, {
      enrollmentId: south.enrollmentId,
      batchId: ids.batchA,
    });
    const n = (await generate(north.accountId, shift(current, 2))) as {
      invoiceId: string;
    };
    const s2 = (await generate(south.accountId, shift(current, 2))) as {
      invoiceId: string;
    };
    await cancel(s2.invoiceId);
    const month = await listFeeInvoices(handle.db, owner, {
      period: shift(current, 2),
    });
    const mine = month.filter((i) =>
      [n.invoiceId, s2.invoiceId].includes(i.id),
    );
    expect(mine.map((i) => i.id).sort()).toEqual(
      [n.invoiceId, s2.invoiceId].sort(),
    );
    expect(month.every((i) => i.period === shift(current, 2))).toBe(true);
    const cancelled = await listFeeInvoices(handle.db, owner, {
      status: "cancelled",
    });
    expect(cancelled.every((i) => i.status === "cancelled")).toBe(true);
    expect(cancelled.map((i) => i.id)).toContain(s2.invoiceId);
    const unpaid = await listFeeInvoices(handle.db, owner, {
      status: "unpaid",
    });
    expect(unpaid.map((i) => i.id)).toContain(n.invoiceId);
    expect(unpaid.map((i) => i.id)).not.toContain(s2.invoiceId);
    // Unknown filters are ignored rather than trusted.
    expect(
      (
        await listFeeInvoices(handle.db, owner, {
          status: "bogus",
          period: "x",
        })
      ).length,
    ).toBeGreaterThan(0);

    const southOnly = await listFeeInvoices(handle.db, accountantSouth);
    expect(southOnly.every((i) => i.branchId === ids.south)).toBe(true);
    expect(await listFeeInvoices(handle.db, ownerBeta)).toEqual(
      (await listFeeInvoices(handle.db, ownerBeta)).filter(
        (i) => i.branchId === ids.betaBranch,
      ),
    );
    await expect(listFeeInvoices(handle.db, teacher)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );

    const account = await getFeeAccount(handle.db, principal, north.accountId);
    expect(account).toMatchObject({
      id: north.accountId,
      branchName: "North",
      programName: "School",
      enrollmentStatus: "active",
    });
    expect(
      await getFeeAccount(handle.db, accountantSouth, north.accountId),
    ).toBeNull();
    expect(
      await getFeeAccount(handle.db, ownerBeta, north.accountId),
    ).toBeNull();
    expect(await getFeeAccount(handle.db, owner, "nope")).toBeNull();
  });
});

describe("what the database refuses (16B)", () => {
  it("changing or deleting a cancellation, a second cancellation, and a second live invoice for a month", async () => {
    const { accountId } = await enrol(owner, ids.pNorthSchool);
    const { invoiceId } = (await generate(accountId)) as { invoiceId: string };
    const copyInvoice = (number: string, revision: number) =>
      handle.pool.query(
        "insert into fee_invoices (tenant_id, fee_account_id, branch_id, invoice_number, period_month, revision, due_on, issued_by_user_id) select tenant_id, fee_account_id, branch_id, $2, period_month, $3, due_on, issued_by_user_id from fee_invoices where id = $1",
        [invoiceId, number, revision],
      );
    await expect(copyInvoice("X-LIVE", 1)).rejects.toThrow(
      /fee_invoices_one_live_per_month|live invoice/,
    );
    await expect(copyInvoice("X-SAME", 0)).rejects.toThrow(
      /live invoice|fee_invoices_account_period_revision_key/,
    );
    await cancel(invoiceId);
    await expect(
      sql(
        "update fee_invoice_cancellations set reason = 'changed' where invoice_id = $1",
        [invoiceId],
      ),
    ).rejects.toThrow(/never change/);
    await expect(
      sql("delete from fee_invoice_cancellations where invoice_id = $1", [
        invoiceId,
      ]),
    ).rejects.toThrow(/never deleted/);
    await expect(
      sql(
        "insert into fee_invoice_cancellations (tenant_id, invoice_id, reason, cancelled_by_user_id) values ($1, $2, 'twice', $3)",
        [ids.alpha, invoiceId, owner.userId],
      ),
    ).rejects.toThrow(/fee_invoice_cancellations_invoice_key/);
    await expect(
      sql(
        "insert into fee_invoice_cancellations (tenant_id, invoice_id, reason, cancelled_by_user_id) values ($1, $2, ' ', $3)",
        [ids.alpha, invoiceId, owner.userId],
      ),
    ).rejects.toThrow(/fee_invoice_cancellations_reason_valid|_invoice_key/);
    await expect(
      sql(
        "insert into fee_invoice_cancellations (tenant_id, invoice_id, reason, cancelled_by_user_id) values ($1, $2, 'other institute', $3)",
        [ids.beta, invoiceId, owner.userId],
      ),
    ).rejects.toThrow(/fee_invoice_cancellations_invoice_fk/);
    // Once cancelled, a new revision is allowed; a revision number is never reused.
    await copyInvoice("X-REV1", 1);
    await expect(copyInvoice("X-REV0", 0)).rejects.toThrow(
      /live invoice|fee_invoices_account_period_revision_key/,
    );
  });
});

describe("fees after a promotion (ADR-0088)", () => {
  /** The class whose tuition fee a month was billed with; null for the fee that suits every class. */
  const priceOf = async (accountId: string, period: string) => {
    const made = await generate(accountId, period);
    if (made.status === "nothing_due") throw new Error("expected an invoice");
    const [line] = await sql<{ class_id: string | null }>(
      `select s.class_id from fee_invoice_items i join fee_structures s on s.id = i.fee_structure_id
        where i.invoice_id = $1 and i.fee_head_id = $2`,
      [made.invoiceId, ids.tuition],
    );
    return {
      status: made.status,
      id: made.invoiceId,
      classId: line!.class_id,
    };
  };

  /** A student enrolled and placed `months` ago in a section (an enrollment's own dates can never be edited). */
  async function pupil(sectionId: string, months: number) {
    const since = `${shift(current, -months)}-02`;
    const [student] = await sql<{ id: string }>(
      "insert into students (tenant_id, full_name) values ($1, $2) returning id",
      [ids.alpha, `Earlier Child ${++child}`],
    );
    const [enrollment] = await sql<{ id: string }>(
      "insert into student_enrollments (tenant_id, student_id, branch_program_id, branch_id, activated_by_user_id, activated_at) values ($1, $2, $3, $4, $5, $6::date) returning id",
      [
        ids.alpha,
        student!.id,
        ids.pNorthSchool,
        ids.north,
        owner.userId,
        since,
      ],
    );
    const enrollmentId = enrollment!.id;
    const [account] = await sql<{ id: string }>(
      "insert into fee_accounts (tenant_id, enrollment_id, branch_program_id, branch_id) values ($1, $2, $3, $4) returning id",
      [ids.alpha, enrollmentId, ids.pNorthSchool, ids.north],
    );
    const accountId = account!.id;
    await sql(
      `insert into enrollment_placements (tenant_id, enrollment_id, branch_program_id, branch_id, academic_year_id, class_id, section_id, placed_by_user_id, placed_at)
       select tenant_id, $1, branch_program_id, branch_id, academic_year_id, class_id, id, $3, $4::date from school_sections where id = $2`,
      [enrollmentId, sectionId, owner.userId, since],
    );
    return { enrollmentId, accountId };
  }
  const makeYear = async (name: string, from: string, before: string) =>
    (
      await createAcademicYear(handle.db, owner, {
        name,
        startsOn: `${from}-01`,
        endsOn: (
          await sql<{ d: string }>("select (($1::date) - 1)::text as d", [
            `${before}-01`,
          ])
        )[0]!.d,
      })
    ).id;

  it("promoted after the new year began: that month bills the new class; earlier months and old invoices do not change", async () => {
    // `ids.year` starts this month, as the school year does in April.
    const lastYear = await makeYear("Last year", shift(current, -12), current);
    const old = (
      await createSchoolSection(handle.db, owner, {
        classId: ids.class5!,
        academicYearId: lastYear,
        name: "A",
      })
    ).id;
    const { enrollmentId, accountId } = await pupil(old, 3);
    const before = await priceOf(accountId, shift(current, -2));
    expect(before).toMatchObject({
      status: "created",
      classId: ids.class5,
    });
    const frozen = await getFeeInvoice(handle.db, owner, before.id);

    await promoteSection(handle.db, owner, {
      sectionId: old,
      targetSectionId: ids.section6!,
      enrollmentIds: [enrollmentId],
    });

    expect((await priceOf(accountId, current)).classId).toBe(ids.class6);
    // A month of the old year that is billed only now still uses the old class.
    expect((await priceOf(accountId, shift(current, -1))).classId).toBe(
      ids.class5,
    );
    expect(await priceOf(accountId, shift(current, -2))).toMatchObject({
      status: "existing",
      id: before.id,
    });
    expect(await getFeeInvoice(handle.db, owner, before.id)).toEqual(frozen);
  });

  it("promoted before the year ended: the rest of the old year still bills the old class", async () => {
    const nextYear = await makeYear(
      "Next year",
      shift(current, 12),
      shift(current, 24),
    );
    const next = (
      await createSchoolSection(handle.db, owner, {
        classId: ids.class6!,
        academicYearId: nextYear,
        name: "A",
      })
    ).id;
    const { enrollmentId, accountId } = await enrol(owner, ids.pNorthSchool!);
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId,
      sectionId: ids.section5!,
    });
    await promoteSection(handle.db, owner, {
      sectionId: ids.section5!,
      targetSectionId: next,
      enrollmentIds: [enrollmentId],
    });
    for (const ahead of [0, 1, 2])
      expect((await priceOf(accountId, shift(current, ahead))).classId).toBe(
        ids.class5,
      );
    // The first month of the new year has no class 6 fee set for that year, so the general one applies.
    expect((await priceOf(accountId, shift(current, 12))).classId).toBeNull();
  });
});
