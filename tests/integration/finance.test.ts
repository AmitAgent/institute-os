import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { ZodError } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import { createCourse } from "@/modules/academics-coaching";
import {
  archiveSchoolClass,
  createAcademicYear,
  createSchoolClass,
} from "@/modules/academics-school";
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
  linkExistingStudent,
  confirmNewStudent,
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
import {
  backfillFeeAccounts,
  ensureFeeAccount,
  listFeeAccountsForStudent,
  DuplicateFeeHeadError,
  DuplicateFeeStructureError,
  FeePairUnavailableError,
  FeeTargetMismatchError,
  FinanceArchivedError,
  FinanceNotFoundError,
  archiveFeeHead,
  archiveFeeStructure,
  createFeeHead,
  createFeeStructure,
  getFeeStructure,
  listFeeHeads,
  listFeeStructures,
  renameFeeHead,
  restoreFeeStructure,
  updateFeeStructure,
} from "@/modules/finance";
import { templateClause } from "./template-db";

/**
 * Phase 15 acceptance tests on a real, throwaway PostgreSQL database: fee heads and structures (15A.1), and per-
 * enrollment fee accounts (15B, further down), with tenant and branch isolation and what the database refuses.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_fin_${process.pid}_${Date.now()}`;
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
let accountant: AccessContext; // fees.read + fees.manage, not fees.configure
let principalNorth: AccessContext; // fees.read, limited to north
let teacher: AccessContext; // no fee permission
let configNorth: AccessContext; // tenant-made role with fees.configure, limited to north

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

let counter = 0;
const structure = (extra: Record<string, unknown> = {}) => ({
  feeHeadId: ids.tuition!,
  branchProgramId: ids.pNorthSchool!,
  name: `Structure ${++counter}`,
  amount: "1,500",
  scheduleKind: "recurring" as const,
  intervalMonths: 1,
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
  handle = createDb(testUrl, { max: 8 });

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

  ids.year = (
    await createAcademicYear(handle.db, owner, {
      name: "2026-27",
      startsOn: "2026-04-01",
      endsOn: "2027-03-31",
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
  ids.course = (
    await createCourse(handle.db, owner, {
      branchProgramId: ids.pSouthCoaching,
      name: "JEE Foundation",
    })
  ).id;
  ids.tuition = (
    await createFeeHead(handle.db, owner, { name: "Tuition fee" })
  ).id;
  ids.admission = (
    await createFeeHead(handle.db, owner, { name: "Admission fee" })
  ).id;
  ids.betaHead = (
    await createFeeHead(handle.db, ownerBeta, { name: "Tuition fee" })
  ).id;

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
    "insert into roles (tenant_id, key, name) values ($1, 'fee_admin', 'Fee admin') returning id",
    [ids.alpha],
  );
  await sql(
    "insert into role_permissions (tenant_id, role_id, permission_id) select $1, $2, id from permissions where key in ('fees.read', 'fees.configure')",
    [ids.alpha, role!.id],
  );
  const configNorthId = await member(
    ids.alpha,
    "fee-admin@example.in",
    "fee_admin",
  );
  for (const userId of [principalId, configNorthId]) {
    await setBranchScopeUnchecked(
      handle.db,
      { tenantId: ids.alpha, userId, branchIds: [ids.north] },
      script,
    );
  }
  accountant = await contextOf(accountantId, ids.alpha);
  principalNorth = await contextOf(principalId, ids.alpha);
  teacher = await contextOf(teacherId, ids.alpha);
  configNorth = await contextOf(configNorthId, ids.alpha);
});

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("fee heads (15A.1)", () => {
  it("are per institute, case-blind unique, renamed and archived with an activity row", async () => {
    await expect(
      createFeeHead(handle.db, owner, { name: "tuition FEE" }),
    ).rejects.toBeInstanceOf(DuplicateFeeHeadError);
    const { id } = await createFeeHead(handle.db, owner, { name: "Exam fee" });
    expect(
      await renameFeeHead(handle.db, owner, id, { name: "Examination fee" }),
    ).toEqual({ change: "updated" });
    expect(await archiveFeeHead(handle.db, owner, id)).toEqual({
      change: "archived",
    });
    await expect(
      renameFeeHead(handle.db, owner, id, { name: "Again" }),
    ).rejects.toBeInstanceOf(FinanceArchivedError);
    const names = (await listFeeHeads(handle.db, accountant)).map(
      (head) => head.name,
    );
    expect(names).toEqual(["Admission fee", "Tuition fee"]);
    const audit = await sql(
      "select action from audit_logs where resource_id = $1 order by created_at",
      [id],
    );
    expect(audit.map((r) => r.action)).toEqual([
      "fee_head.created",
      "fee_head.updated",
      "fee_head.archived",
    ]);
  });
  it("only the owner role changes them; another institute sees none of them", async () => {
    for (const context of [accountant, principalNorth, teacher, configNorth]) {
      await expect(
        createFeeHead(handle.db, context, { name: "Nope" }),
      ).rejects.toBeInstanceOf(AccessDeniedError);
    }
    await expect(listFeeHeads(handle.db, teacher)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    const beta = await listFeeHeads(handle.db, ownerBeta);
    expect(beta.map((head) => head.id)).toEqual([ids.betaHead]);
    await expect(
      renameFeeHead(handle.db, ownerBeta, ids.tuition!, { name: "x" }),
    ).rejects.toBeInstanceOf(FinanceNotFoundError);
  });
});

describe("fee structures (15A.1)", () => {
  it("stores integer paise and a schedule that is data, not 'monthly'", async () => {
    const monthly = await createFeeStructure(
      handle.db,
      owner,
      structure({ classId: ids.class5, academicYearId: ids.year, dueDay: 10 }),
    );
    const quarterly = await createFeeStructure(
      handle.db,
      owner,
      structure({ classId: ids.class6, intervalMonths: 3, amount: "4,500.50" }),
    );
    const once = await createFeeStructure(
      handle.db,
      owner,
      structure({
        feeHeadId: ids.admission,
        scheduleKind: "one_time",
        intervalMonths: undefined,
        amount: "2000",
      }),
    );
    const view = await getFeeStructure(handle.db, accountant, quarterly.id);
    expect(view).toMatchObject({
      amountPaise: 450050,
      scheduleKind: "recurring",
      intervalMonths: 3,
      className: "Class 6",
      currency: "INR",
    });
    expect(await getFeeStructure(handle.db, owner, monthly.id)).toMatchObject({
      amountPaise: 150000,
      intervalMonths: 1,
      dueDay: 10,
      academicYearName: "2026-27",
    });
    expect(await getFeeStructure(handle.db, owner, once.id)).toMatchObject({
      scheduleKind: "one_time",
      intervalMonths: null,
    });
    const [raw] = await sql<{ amount_paise: string }>(
      "select amount_paise from fee_structures where id = $1",
      [quarterly.id],
    );
    expect(raw!.amount_paise).toBe("450050");
  });
  it("a coaching structure targets a course in its own pair", async () => {
    const { id } = await createFeeStructure(
      handle.db,
      owner,
      structure({ branchProgramId: ids.pSouthCoaching, courseId: ids.course }),
    );
    expect(await getFeeStructure(handle.db, owner, id)).toMatchObject({
      courseName: "JEE Foundation",
      branchName: "South",
    });
  });
  it("refuses a class in a coaching pair, a course in a school pair, an archived class, and another institute's pair", async () => {
    await expect(
      createFeeStructure(
        handle.db,
        owner,
        structure({ branchProgramId: ids.pSouthCoaching, classId: ids.class5 }),
      ),
    ).rejects.toBeInstanceOf(FeeTargetMismatchError);
    await expect(
      createFeeStructure(handle.db, owner, structure({ courseId: ids.course })),
    ).rejects.toBeInstanceOf(FeeTargetMismatchError);
    const old = (
      await createSchoolClass(handle.db, owner, {
        branchProgramId: ids.pNorthSchool,
        name: "Old class",
      })
    ).id;
    await archiveSchoolClass(handle.db, owner, old);
    await expect(
      createFeeStructure(handle.db, owner, structure({ classId: old })),
    ).rejects.toBeInstanceOf(FeeTargetMismatchError);
    await expect(
      createFeeStructure(
        handle.db,
        owner,
        structure({ branchProgramId: ids.pBeta }),
      ),
    ).rejects.toBeInstanceOf(FeePairUnavailableError);
    await expect(
      createFeeStructure(
        handle.db,
        owner,
        structure({ feeHeadId: ids.betaHead }),
      ),
    ).rejects.toBeInstanceOf(FeeTargetMismatchError);
  });
  it("one active structure per head and target; archiving frees it, restoring checks again", async () => {
    const target = {
      feeHeadId: ids.admission,
      branchProgramId: ids.pSouthCoaching,
      scheduleKind: "one_time" as const,
      intervalMonths: undefined,
    };
    const first = await createFeeStructure(handle.db, owner, structure(target));
    await expect(
      createFeeStructure(handle.db, owner, structure(target)),
    ).rejects.toBeInstanceOf(DuplicateFeeStructureError);
    await archiveFeeStructure(handle.db, owner, first.id);
    const second = await createFeeStructure(
      handle.db,
      owner,
      structure(target),
    );
    await expect(
      restoreFeeStructure(handle.db, owner, first.id),
    ).rejects.toBeInstanceOf(DuplicateFeeStructureError);
    expect(second.id).not.toBe(first.id);
  });
  it("updates terms only, records old and new amounts in the activity log, and refuses archived ones", async () => {
    const { id } = await createFeeStructure(
      handle.db,
      owner,
      structure({
        branchProgramId: ids.pSouthCoaching,
        courseId: ids.course,
        feeHeadId: ids.admission,
        scheduleKind: "one_time",
        intervalMonths: undefined,
      }),
    );
    const terms = {
      name: "Course fee",
      amount: "12,000",
      scheduleKind: "recurring" as const,
      intervalMonths: "6",
    };
    expect(await updateFeeStructure(handle.db, owner, id, terms)).toEqual({
      change: "updated",
    });
    expect(await updateFeeStructure(handle.db, owner, id, terms)).toEqual({
      change: "none",
    });
    const [audit] = await sql<{
      previous_values: Record<string, unknown>;
      new_values: Record<string, unknown>;
    }>(
      "select previous_values, new_values from audit_logs where action = 'fee_structure.updated' and resource_id = $1",
      [id],
    );
    expect(audit!.new_values).toMatchObject({
      amountPaise: 1200000,
      intervalMonths: 6,
      scheduleKind: "recurring",
    });
    expect(audit!.previous_values).toMatchObject({
      scheduleKind: "one_time",
      intervalMonths: null,
    });
    await archiveFeeStructure(handle.db, owner, id);
    await expect(
      updateFeeStructure(handle.db, owner, id, terms),
    ).rejects.toBeInstanceOf(FinanceArchivedError);
  });
  it("bad input is refused before the database", async () => {
    await expect(
      createFeeStructure(handle.db, owner, structure({ amount: "12.345" })),
    ).rejects.toBeInstanceOf(ZodError);
  });
});

describe("who sees and changes fee structures (15A.1)", () => {
  it("non-owners read but never change; teachers cannot read", async () => {
    const [one] = await listFeeStructures(handle.db, accountant);
    for (const context of [accountant, principalNorth]) {
      await expect(
        createFeeStructure(handle.db, context, structure()),
      ).rejects.toBeInstanceOf(AccessDeniedError);
      await expect(
        updateFeeStructure(handle.db, context, one!.id, {
          name: "x",
          amount: "1",
          scheduleKind: "one_time",
        }),
      ).rejects.toBeInstanceOf(AccessDeniedError);
      await expect(
        archiveFeeStructure(handle.db, context, one!.id),
      ).rejects.toBeInstanceOf(AccessDeniedError);
    }
    await expect(listFeeStructures(handle.db, teacher)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
  });
  it("a branch-limited reader sees only their branches; a branch-limited configurer changes only theirs", async () => {
    const visible = await listFeeStructures(handle.db, principalNorth, {
      includeArchived: true,
    });
    expect(visible.length).toBeGreaterThan(0);
    expect(visible.every((s) => s.branchId === ids.north)).toBe(true);
    const south = (
      await listFeeStructures(handle.db, owner, { includeArchived: true })
    ).find((s) => s.branchId === ids.south)!;
    expect(
      await getFeeStructure(handle.db, principalNorth, south.id),
    ).toBeNull();
    await expect(
      archiveFeeStructure(handle.db, configNorth, south.id),
    ).rejects.toBeInstanceOf(FinanceNotFoundError);
    await expect(
      createFeeStructure(
        handle.db,
        configNorth,
        structure({ branchProgramId: ids.pSouthCoaching }),
      ),
    ).rejects.toBeInstanceOf(FeePairUnavailableError);
    const own = await createFeeStructure(
      handle.db,
      configNorth,
      structure({
        feeHeadId: ids.admission,
        classId: ids.class6,
        scheduleKind: "one_time",
        intervalMonths: undefined,
      }),
    );
    expect(own.id).toBeTruthy();
  });
  it("another institute sees and changes nothing", async () => {
    expect(await listFeeStructures(handle.db, ownerBeta)).toEqual([]);
    const [one] = await listFeeStructures(handle.db, owner);
    expect(await getFeeStructure(handle.db, ownerBeta, one!.id)).toBeNull();
    await expect(
      archiveFeeStructure(handle.db, ownerBeta, one!.id),
    ).rejects.toBeInstanceOf(FinanceNotFoundError);
  });
});

describe("what the database refuses (15A.1)", () => {
  const insert = (values: Record<string, unknown>) => {
    const row: Record<string, unknown> = {
      tenant_id: ids.alpha,
      fee_head_id: ids.tuition,
      branch_program_id: ids.pNorthSchool,
      branch_id: ids.north,
      name: "Raw",
      amount_paise: 100,
      schedule_kind: "one_time",
      ...values,
    };
    const keys = Object.keys(row);
    return handle.pool.query(
      `insert into fee_structures (${keys.join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")})`,
      Object.values(row),
    );
  };
  it("zero, negative and too-large amounts, and other currencies", async () => {
    for (const amount of [0, -100, 1_000_000_001]) {
      await expect(insert({ amount_paise: amount })).rejects.toThrow(
        /fee_structures_amount_valid/,
      );
    }
    await expect(insert({ currency: "USD" })).rejects.toThrow(
      /fee_structures_currency_valid/,
    );
  });
  it("a bad schedule or due day", async () => {
    await expect(insert({ schedule_kind: "recurring" })).rejects.toThrow(
      /fee_structures_schedule_valid/,
    );
    await expect(insert({ interval_months: 1 })).rejects.toThrow(
      /fee_structures_schedule_valid/,
    );
    await expect(insert({ schedule_kind: "weekly" })).rejects.toThrow(
      /fee_structures_schedule_valid/,
    );
    await expect(insert({ due_day: 31 })).rejects.toThrow(
      /fee_structures_due_day_valid/,
    );
  });
  it("both a class and a course, or a target from another pair or institute", async () => {
    await expect(
      insert({ class_id: ids.class5, course_id: ids.course }),
    ).rejects.toThrow(/fee_structures_one_target/);
    await expect(insert({ course_id: ids.course })).rejects.toThrow(
      /fee_structures_course_fk/,
    );
    await expect(
      insert({
        branch_program_id: ids.pSouthCoaching,
        branch_id: ids.south,
        class_id: ids.class5,
      }),
    ).rejects.toThrow(/fee_structures_class_fk/);
    await expect(insert({ fee_head_id: ids.betaHead })).rejects.toThrow(
      /fee_structures_fee_head_fk/,
    );
    await expect(insert({ branch_id: ids.south })).rejects.toThrow(
      /fee_structures_pair_fk/,
    );
  });
  it("deleting a fee head or structure", async () => {
    await expect(
      handle.pool.query("delete from fee_structures where tenant_id = $1", [
        ids.alpha,
      ]),
    ).rejects.toThrow(/archived, never deleted/);
    await expect(
      handle.pool.query("delete from fee_heads where id = $1", [ids.tuition]),
    ).rejects.toThrow(/archived, never deleted/);
  });
});

let child = 0;
/** A new or (with studentId) existing child, applied, approved and activated into one pair. */
async function enrol(
  context: AccessContext,
  pairId: string,
  studentId?: string,
) {
  const { id } = await createApplication(handle.db, context, {
    applicantName: `Fee Child ${++child}`,
    dateOfBirth: "2014-06-30",
    guardianName: `Fee Guardian ${child}`,
    guardianPhone: "90000 12345",
  });
  if (studentId) await linkExistingStudent(handle.db, context, id, studentId);
  else await confirmNewStudent(handle.db, context, id);
  await selectBranchProgram(handle.db, context, id, pairId);
  await submitApplication(handle.db, context, id);
  await approveApplication(handle.db, context, id);
  return activateApplication(handle.db, context, id);
}
const accountsOf = (enrollmentId: string) =>
  sql<{ id: string; branch_id: string; branch_program_id: string }>(
    "select id, branch_id, branch_program_id from fee_accounts where enrollment_id = $1",
    [enrollmentId],
  );

describe("fee accounts (15B)", () => {
  it("activation opens exactly one account per enrollment, with the enrollment's pair and branch", async () => {
    const { enrollmentId } = await enrol(owner, ids.pNorthSchool);
    const rows = await accountsOf(enrollmentId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      branch_id: ids.north,
      branch_program_id: ids.pNorthSchool,
    });
    const audit = await sql(
      "select 1 from audit_logs where action = 'fee_account.opened' and resource_id = $1",
      [rows[0]!.id],
    );
    expect(audit).toHaveLength(1);
  });
  it("a student in school and coaching has two separate accounts", async () => {
    const school = await enrol(owner, ids.pNorthSchool);
    const coaching = await enrol(owner, ids.pSouthCoaching, school.studentId);
    expect(coaching.studentId).toBe(school.studentId);
    const accounts = await listFeeAccountsForStudent(
      handle.db,
      owner,
      school.studentId,
    );
    expect([...accounts.keys()].sort()).toEqual(
      [school.enrollmentId, coaching.enrollmentId].sort(),
    );
    expect(accounts.get(school.enrollmentId)!.id).not.toBe(
      accounts.get(coaching.enrollmentId)!.id,
    );
    // A north-only reader sees the school account only; a teacher sees none; another institute none.
    const north = await listFeeAccountsForStudent(
      handle.db,
      principalNorth,
      school.studentId,
    );
    expect([...north.keys()]).toEqual([school.enrollmentId]);
    await expect(
      listFeeAccountsForStudent(handle.db, teacher, school.studentId),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    expect(
      (await listFeeAccountsForStudent(handle.db, ownerBeta, school.studentId))
        .size,
    ).toBe(0);
  });
  it("if the account cannot be opened, the enrollment is rolled back too", async () => {
    const before = await sql<{ n: string }>(
      "select count(*) as n from student_enrollments",
    );
    await sql(
      `create function fee_test_fail() returns trigger as $$ begin raise exception 'test: no accounts'; end; $$ language plpgsql`,
    );
    await sql(
      "create trigger fee_test_fail before insert on fee_accounts for each row execute function fee_test_fail()",
    );
    try {
      await expect(enrol(owner, ids.pNorthSchool)).rejects.toThrow();
    } finally {
      await sql("drop trigger fee_test_fail on fee_accounts");
      await sql("drop function fee_test_fail()");
    }
    const after = await sql<{ n: string }>(
      "select count(*) as n from student_enrollments",
    );
    expect(after[0]!.n).toBe(before[0]!.n);
  });
  it("backfill opens missing accounts once and is safe to run again; ensure repairs one enrollment", async () => {
    const a = await enrol(owner, ids.pNorthSchool);
    const b = await enrol(ownerBeta, ids.pBeta);
    // Simulate enrollments from before migration 0017: remove their accounts behind the triggers' back.
    await sql(
      "alter table fee_accounts disable trigger fee_accounts_no_delete",
    );
    await sql("delete from fee_accounts where enrollment_id in ($1, $2)", [
      a.enrollmentId,
      b.enrollmentId,
    ]);
    await sql("alter table fee_accounts enable trigger fee_accounts_no_delete");
    expect(await backfillFeeAccounts(handle.db)).toBe(2);
    expect(await backfillFeeAccounts(handle.db)).toBe(0);
    expect(await accountsOf(a.enrollmentId)).toHaveLength(1);
    expect(await accountsOf(b.enrollmentId)).toHaveLength(1);
    const unaccounted = await sql(
      "select 1 from student_enrollments e where not exists (select 1 from fee_accounts f where f.enrollment_id = e.id)",
    );
    expect(unaccounted).toHaveLength(0);

    expect(
      await ensureFeeAccount(handle.db, accountant, a.enrollmentId),
    ).toMatchObject({ opened: false });
    await expect(
      ensureFeeAccount(handle.db, principalNorth, a.enrollmentId),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      ensureFeeAccount(handle.db, owner, b.enrollmentId),
    ).rejects.toBeInstanceOf(FinanceNotFoundError);
  });
  it("the database refuses a second account, a mismatched pair or branch, another institute's enrollment, and any change", async () => {
    const { enrollmentId } = await enrol(owner, ids.pNorthSchool);
    const insert = (over: Record<string, unknown>) =>
      handle.pool.query(
        "insert into fee_accounts (tenant_id, enrollment_id, branch_program_id, branch_id) values ($1, $2, $3, $4)",
        [
          over.tenant ?? ids.alpha,
          enrollmentId,
          over.pair ?? ids.pNorthSchool,
          over.branch ?? ids.north,
        ],
      );
    await expect(insert({})).rejects.toThrow(/fee_accounts_enrollment_key/);
    await sql(
      "alter table fee_accounts disable trigger fee_accounts_no_delete",
    );
    await sql("delete from fee_accounts where enrollment_id = $1", [
      enrollmentId,
    ]);
    await sql("alter table fee_accounts enable trigger fee_accounts_no_delete");
    await expect(
      insert({ pair: ids.pSouthCoaching, branch: ids.south }),
    ).rejects.toThrow(/fee_accounts_enrollment_fk/);
    await expect(insert({ branch: ids.south })).rejects.toThrow(
      /fee_accounts_enrollment_fk/,
    );
    await expect(insert({ tenant: ids.beta })).rejects.toThrow(
      /fee_accounts_enrollment_fk/,
    );
    await insert({});
    await expect(
      sql("update fee_accounts set currency = 'INR' where enrollment_id = $1", [
        enrollmentId,
      ]),
    ).rejects.toThrow(/never change/);
    await expect(
      sql("delete from fee_accounts where enrollment_id = $1", [enrollmentId]),
    ).rejects.toThrow(/never deleted/);
  });
});
