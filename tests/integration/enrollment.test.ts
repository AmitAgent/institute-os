import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { ZodError } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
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
  archiveBranch,
  createBranch,
  createProgram,
  offerProgramAtBranch,
  withdrawProgramFromBranch,
} from "@/modules/organisation";
import {
  ApplicationAlreadyExistsError,
  ApplicationIncompleteError,
  ApplicationNotFoundError,
  BranchProgramUnavailableError,
  InvalidApplicationStepError,
} from "@/modules/admissions/application-errors";
import {
  findPossibleDuplicates,
  confirmNewStudent,
  linkExistingStudent,
} from "@/modules/admissions/application-duplicates";
import {
  listDocuments,
  setDocumentStatus,
} from "@/modules/admissions/application-documents";
import {
  activateApplication,
  approveApplication,
  rejectApplication,
  submitApplication,
} from "@/modules/admissions/application-workflow";
import {
  convertEnquiry,
  createApplication,
  getApplication,
  listApplications,
  selectBranchProgram,
  updateApplicationDetails,
  withdrawApplication,
} from "@/modules/admissions/applications";
import {
  createStudent,
  getStudent,
  listStudents,
} from "@/modules/students/students";
import {
  listEnrollmentHistory,
  listEnrollmentsForStudent,
  setEnrollmentStatus,
} from "@/modules/students/enrollments";
import {
  EnrollmentNotFoundError,
  InvalidEnrollmentChangeError,
  StudentNotFoundError,
} from "@/modules/students/errors";
import { templateClause } from "./template-db";

/**
 * Phase 11 acceptance tests on a real, throwaway PostgreSQL database: applications, duplicate review, approval,
 * admission numbers and independent enrollments (ADR-0010).
 */

const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_enr_${process.pid}_${Date.now()}`;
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
let principal: AccessContext;
let assistant: AccessContext;
let assistantNorth: AccessContext;
let teacher: AccessContext;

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
const count = async (table: string, where = "true") =>
  Number(
    (
      await sql<{ n: string }>(
        `select count(*) as n from ${table} where ${where}`,
      )
    )[0]!.n,
  );

let counter = 0;
const details = (over: Record<string, unknown> = {}) => ({
  applicantName: `Child ${++counter}`,
  dateOfBirth: "2014-06-30",
  guardianName: `Guardian ${counter}`,
  guardianPhone: "90000 12345",
  ...over,
});
/** A new application, reviewed as a new student, with a pair chosen. Stops before submitting. */
async function ready(
  pairId: string,
  over: Record<string, unknown> = {},
  ctx: AccessContext = owner,
) {
  const { id } = await createApplication(handle.db, ctx, details(over));
  await confirmNewStudent(handle.db, ctx, id);
  await selectBranchProgram(handle.db, ctx, id, pairId);
  return id;
}
/** Submitted and approved (approval is required by default). */
async function approved(pairId: string, over: Record<string, unknown> = {}) {
  const id = await ready(pairId, over);
  await submitApplication(handle.db, owner, id);
  await approveApplication(handle.db, owner, id);
  return id;
}
async function enrolled(pairId: string, over: Record<string, unknown> = {}) {
  const id = await approved(pairId, over);
  return { id, ...(await activateApplication(handle.db, owner, id)) };
}
async function makeEnquiry(
  tenantId: string,
  over: {
    branchId?: string | null;
    programId?: string | null;
    status?: string;
  } = {},
) {
  const [row] = await sql<{ id: string }>(
    `insert into admission_enquiries (tenant_id, branch_id, program_id, child_name, guardian_name, phone, consent_notice_text, status)
     values ($1, $2, $3, $4, $5, $6, 'consent', $7) returning id`,
    [
      tenantId,
      over.branchId ?? null,
      over.programId ?? null,
      `Enquiry Child ${++counter}`,
      `Enquiry Guardian ${counter}`,
      "98765 43210",
      over.status ?? "new",
    ],
  );
  return row!.id;
}

beforeAll(async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${testDbName}"${templateClause()}`);
  await admin.end();
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    env: testEnv,
    stdio: "ignore",
  });
  handle = createDb(testUrl, { max: 6 });

  ids.alpha = await makeTenant("alpha");
  ids.beta = await makeTenant("beta");
  await ensureRoleTemplates(handle.db, ids.alpha);
  await ensureRoleTemplates(handle.db, ids.beta);
  const ownerAlpha = await makeUser("owner-alpha@example.in");
  const ownerBetaId = await makeUser("owner-beta@example.in");
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: ownerAlpha },
    script,
  );
  await bootstrapOwnerUnchecked(
    handle.db,
    { tenantId: ids.beta, userId: ownerBetaId },
    script,
  );
  const principalId = await member(
    ids.alpha,
    "principal@example.in",
    "principal",
  );
  const assistantId = await member(
    ids.alpha,
    "assistant@example.in",
    "admission_assistant",
  );
  const northId = await member(
    ids.alpha,
    "assistant-north@example.in",
    "admission_assistant",
  );
  const teacherId = await member(ids.alpha, "teacher@example.in", "teacher");

  owner = await contextOf(ownerAlpha, ids.alpha);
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
  ids.pNorthCoaching = (
    await offerProgramAtBranch(handle.db, owner, {
      branchId: ids.north,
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
  await setBranchScopeUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: northId, branchIds: [ids.north] },
    script,
  );

  principal = await contextOf(principalId, ids.alpha);
  assistant = await contextOf(assistantId, ids.alpha);
  assistantNorth = await contextOf(northId, ids.alpha);
  teacher = await contextOf(teacherId, ids.alpha);
});

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("one student, independent enrollments", () => {
  it("lets the same student hold a school and a coaching enrollment as two independent records", async () => {
    const first = await enrolled(ids.pNorthSchool, {
      applicantName: "Asha Kumari",
      dateOfBirth: "2012-03-09",
    });
    // Second application for the same child: the reviewer links the existing student, then enrols in coaching.
    const { id: second } = await createApplication(
      handle.db,
      owner,
      details({ applicantName: "asha  KUMARI", dateOfBirth: "2012-03-09" }),
    );
    const matches = await findPossibleDuplicates(handle.db, owner, second);
    expect(matches.map((m) => m.studentId)).toEqual([first.studentId]);
    expect(matches[0]!.sameDateOfBirth).toBe(true);
    expect(matches[0]!.enrollments).toHaveLength(1);
    await linkExistingStudent(handle.db, owner, second, first.studentId);
    await selectBranchProgram(handle.db, owner, second, ids.pSouthCoaching);
    await submitApplication(handle.db, owner, second);
    await approveApplication(handle.db, owner, second);
    const result = await activateApplication(handle.db, owner, second);

    expect(result.studentId).toBe(first.studentId);
    expect(result.enrollmentId).not.toBe(first.enrollmentId);
    expect(await count("students", `id = '${first.studentId}'`)).toBe(1);
    const list = await listEnrollmentsForStudent(
      handle.db,
      owner,
      first.studentId,
    );
    expect(list).toHaveLength(2);
    expect(new Set(list.map((e) => e.programName))).toEqual(
      new Set(["School", "Coaching"]),
    );
    expect(new Set(list.map((e) => e.id)).size).toBe(2);
    // One identity, one admission number.
    expect(
      (await getStudent(handle.db, owner, first.studentId)).admissionNumber,
    ).toMatch(/^ADM-\d{5}$/);

    // Changing one enrollment never touches the other.
    await setEnrollmentStatus(
      handle.db,
      owner,
      first.enrollmentId,
      "withdrawn",
      "moved away",
    );
    const after = await listEnrollmentsForStudent(
      handle.db,
      owner,
      first.studentId,
    );
    expect(after.find((e) => e.id === first.enrollmentId)!.status).toBe(
      "withdrawn",
    );
    expect(after.find((e) => e.id === result.enrollmentId)!.status).toBe(
      "active",
    );
  });

  it("enrols a coaching-only student with no school enrollment at all", async () => {
    const result = await enrolled(ids.pSouthCoaching, {
      applicantName: "Kabir Coaching Only",
      dateOfBirth: "2011-07-21",
    });
    const list = await listEnrollmentsForStudent(
      handle.db,
      owner,
      result.studentId,
    );
    expect(list.map((e) => [e.programName, e.status])).toEqual([
      ["Coaching", "active"],
    ]);
    expect(
      await count("student_enrollments", `student_id = '${result.studentId}'`),
    ).toBe(1);
  });

  it("puts no unique key on (student, branch-program): a student can hold several enrollments", async () => {
    const keys = await sql<{ def: string }>(
      "select pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'student_enrollments'::regclass and contype = 'u'",
    );
    for (const key of keys) {
      expect(key.def).not.toMatch(/student_id/);
    }
  });
});

describe("admission numbers", () => {
  it("never gives two students the same number, even when admissions are activated at the same moment", async () => {
    const applications = [];
    for (let i = 0; i < 8; i++)
      applications.push(await approved(ids.pNorthSchool));
    const results = await Promise.all(
      applications.map((id) => activateApplication(handle.db, owner, id)),
    );
    const numbers = await sql<{ admission_number: string }>(
      `select admission_number from students where id = any($1::uuid[])`,
      [results.map((r) => r.studentId)],
    );
    const unique = new Set(numbers.map((n) => n.admission_number));
    expect(numbers).toHaveLength(8);
    expect(unique.size).toBe(8);
    for (const n of unique) expect(n).toMatch(/^ADM-\d{5}$/);
  });

  it("numbers each institute separately, and a student keeps the number for life", async () => {
    const betaApp = await createApplication(handle.db, ownerBeta, details());
    await confirmNewStudent(handle.db, ownerBeta, betaApp.id);
    await selectBranchProgram(handle.db, ownerBeta, betaApp.id, ids.pBeta);
    await submitApplication(handle.db, ownerBeta, betaApp.id);
    await approveApplication(handle.db, ownerBeta, betaApp.id);
    const { studentId } = await activateApplication(
      handle.db,
      ownerBeta,
      betaApp.id,
    );
    expect(
      (await getStudent(handle.db, ownerBeta, studentId)).admissionNumber,
    ).toBe("ADM-00001");
    await expect(
      sql("update students set admission_number = 'ADM-99999' where id = $1", [
        studentId,
      ]),
    ).rejects.toThrow(/cannot be changed/);
    await expect(
      sql("update students set admission_number = null where id = $1", [
        studentId,
      ]),
    ).rejects.toThrow(/cannot be changed/);
  });

  it("does not use up a number when activation fails", async () => {
    const before = (
      await sql<{ last_number: number }>(
        "select last_number from admission_number_counters where tenant_id = $1",
        [ids.alpha],
      )
    )[0]!.last_number;
    const id = await approved(ids.pNorthSchool);
    await sql("update branch_programs set archived_at = now() where id = $1", [
      ids.pNorthSchool,
    ]);
    await expect(
      activateApplication(handle.db, owner, id),
    ).rejects.toBeInstanceOf(BranchProgramUnavailableError);
    await sql("update branch_programs set archived_at = null where id = $1", [
      ids.pNorthSchool,
    ]);
    const after = (
      await sql<{ last_number: number }>(
        "select last_number from admission_number_counters where tenant_id = $1",
        [ids.alpha],
      )
    )[0]!.last_number;
    expect(after).toBe(before);
  });
});

describe("duplicates are reviewed by a person, never merged", () => {
  it("does not merge or list students just because a guardian phone number is shared", async () => {
    const a = await enrolled(ids.pNorthSchool, {
      applicantName: "Ravi Sharma",
      guardianPhone: "99999 11111",
    });
    const b = await createApplication(
      handle.db,
      owner,
      details({ applicantName: "Meena Sharma", guardianPhone: "99999 11111" }),
    );
    expect(await findPossibleDuplicates(handle.db, owner, b.id)).toEqual([]);
    await confirmNewStudent(handle.db, owner, b.id);
    await selectBranchProgram(handle.db, owner, b.id, ids.pNorthSchool);
    await submitApplication(handle.db, owner, b.id);
    await approveApplication(handle.db, owner, b.id);
    const result = await activateApplication(handle.db, owner, b.id);
    expect(result.studentId).not.toBe(a.studentId);
  });

  it("refuses to submit until the possible duplicates have been reviewed", async () => {
    const { id } = await createApplication(handle.db, owner, details());
    await selectBranchProgram(handle.db, owner, id, ids.pNorthSchool);
    await expect(
      submitApplication(handle.db, owner, id),
    ).rejects.toBeInstanceOf(ApplicationIncompleteError);
  });

  it("sends the review back to pending when the child's name changes", async () => {
    const id = await ready(ids.pNorthSchool);
    const current = await getApplication(handle.db, owner, id);
    expect(current.duplicateReviewStatus).toBe("confirmed_new");
    const result = await updateApplicationDetails(handle.db, owner, id, {
      applicantName: "Another Name",
      dateOfBirth: current.dateOfBirth ?? "",
      guardianName: current.guardianName,
      guardianPhone: current.guardianPhone,
    });
    expect(result.reviewReset).toBe(true);
    expect(
      (await getApplication(handle.db, owner, id)).duplicateReviewStatus,
    ).toBe("pending");
    // Only the guardian's phone: the review stands.
    await confirmNewStudent(handle.db, owner, id);
    const again = await updateApplicationDetails(handle.db, owner, id, {
      applicantName: "Another Name",
      dateOfBirth: current.dateOfBirth ?? "",
      guardianName: current.guardianName,
      guardianPhone: "90000 99999",
    });
    expect(again.reviewReset).toBe(false);
  });

  it("the database refuses a submitted application that skipped the review or the pair", async () => {
    const { id } = await createApplication(handle.db, owner, details());
    await expect(
      sql(
        "update admission_applications set status = 'pending_approval' where id = $1",
        [id],
      ),
    ).rejects.toThrow(/ready_when_submitted/);
  });
});

describe("branch-program selection", () => {
  it("rejects a branch-program that is unknown, another institute's, archived or no longer offered", async () => {
    const { id } = await createApplication(handle.db, owner, details());
    for (const bad of [
      "not-a-uuid",
      "00000000-0000-4000-8000-000000000000",
      ids.pBeta,
    ]) {
      await expect(
        selectBranchProgram(handle.db, owner, id, bad),
      ).rejects.toBeInstanceOf(BranchProgramUnavailableError);
    }
    const spare = (
      await offerProgramAtBranch(handle.db, owner, {
        branchId: ids.south,
        programId: ids.school,
      })
    ).id;
    await withdrawProgramFromBranch(handle.db, owner, {
      branchId: ids.south,
      programId: ids.school,
    });
    await expect(
      selectBranchProgram(handle.db, owner, id, spare),
    ).rejects.toBeInstanceOf(BranchProgramUnavailableError);
    // Archiving the whole branch also takes its pairs out of reach.
    await archiveBranch(handle.db, owner, ids.south);
    await expect(
      selectBranchProgram(handle.db, owner, id, ids.pSouthCoaching),
    ).rejects.toBeInstanceOf(BranchProgramUnavailableError);
    await sql("update branches set archived_at = null where id = $1", [
      ids.south,
    ]);
  });

  it("refuses to submit or activate once the chosen pair has been withdrawn", async () => {
    const id = await ready(ids.pNorthCoaching);
    await withdrawProgramFromBranch(handle.db, owner, {
      branchId: ids.north,
      programId: ids.coaching,
    });
    await expect(
      submitApplication(handle.db, owner, id),
    ).rejects.toBeInstanceOf(BranchProgramUnavailableError);
    await offerProgramAtBranch(handle.db, owner, {
      branchId: ids.north,
      programId: ids.coaching,
    });
  });

  it("the database refuses an enrollment whose branch is not its pair's branch, or whose records belong to two institutes", async () => {
    const { studentId } = await enrolled(ids.pNorthSchool);
    const activator = (
      await sql<{ id: string }>("select id from users limit 1")
    )[0]!.id;
    const insert = (
      tenant: string,
      student: string,
      pair: string,
      branch: string,
    ) =>
      sql(
        "insert into student_enrollments (tenant_id, student_id, branch_program_id, branch_id, activated_by_user_id) values ($1, $2, $3, $4, $5)",
        [tenant, student, pair, branch, activator],
      );
    await expect(
      insert(ids.alpha, studentId, ids.pNorthSchool, ids.south),
    ).rejects.toThrow(/pair_branch_fk/);
    await expect(
      insert(ids.alpha, studentId, ids.pBeta, ids.betaBranch),
    ).rejects.toThrow(/pair_branch_fk/);
    await expect(
      insert(ids.beta, studentId, ids.pBeta, ids.betaBranch),
    ).rejects.toThrow(/tenant_student_fk/);
  });
});

describe("approval and activation", () => {
  it("requires approval by default, and only someone who may approve can approve or reject", async () => {
    const id = await ready(ids.pNorthSchool);
    expect(await submitApplication(handle.db, owner, id)).toEqual({
      status: "pending_approval",
    });
    await expect(
      approveApplication(handle.db, assistant, id),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      rejectApplication(handle.db, assistant, id, "no place"),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      activateApplication(handle.db, owner, id),
    ).rejects.toBeInstanceOf(InvalidApplicationStepError);
    await approveApplication(handle.db, principal, id);
    // The principal may approve but not activate; the assistant may activate but not approve.
    await expect(
      activateApplication(handle.db, principal, id),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      activateApplication(handle.db, teacher, id),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    const result = await activateApplication(handle.db, assistant, id);
    expect((await getApplication(handle.db, owner, id)).status).toBe(
      "enrolled",
    );
    expect(result.enrollmentId).toBeTruthy();
  });

  it("rejection needs a reason and is final", async () => {
    const id = await ready(ids.pNorthSchool);
    await submitApplication(handle.db, owner, id);
    await expect(
      rejectApplication(handle.db, owner, id, ""),
    ).rejects.toBeInstanceOf(ZodError);
    await rejectApplication(handle.db, principal, id, "no seats left");
    const application = await getApplication(handle.db, owner, id);
    expect(application.status).toBe("rejected");
    expect(application.decisionReason).toBe("no seats left");
    await expect(
      approveApplication(handle.db, owner, id),
    ).rejects.toBeInstanceOf(InvalidApplicationStepError);
    await expect(
      withdrawApplication(handle.db, owner, id, "changed mind"),
    ).rejects.toBeInstanceOf(InvalidApplicationStepError);
  });

  it("approves on submit when the institute does not require approval", async () => {
    await sql(
      "update tenant_settings set admission_approval_required = false where tenant_id = $1",
      [ids.alpha],
    );
    try {
      const id = await ready(ids.pNorthSchool);
      expect(await submitApplication(handle.db, owner, id)).toEqual({
        status: "approved",
      });
      const result = await activateApplication(handle.db, owner, id);
      expect(result.studentId).toBeTruthy();
    } finally {
      await sql(
        "update tenant_settings set admission_approval_required = true where tenant_id = $1",
        [ids.alpha],
      );
    }
  });

  it("lets only one of two simultaneous activations succeed", async () => {
    const id = await approved(ids.pNorthSchool);
    const before = await count("student_enrollments");
    const results = await Promise.allSettled([
      activateApplication(handle.db, owner, id),
      activateApplication(handle.db, owner, id),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await count("student_enrollments")).toBe(before + 1);
  });

  it("a withdrawn application cannot be activated", async () => {
    const id = await approved(ids.pNorthSchool);
    await withdrawApplication(handle.db, owner, id, "family moved");
    await expect(
      activateApplication(handle.db, owner, id),
    ).rejects.toBeInstanceOf(InvalidApplicationStepError);
  });
});

describe("enquiries become applications", () => {
  it("copies the family's details once, and preselects a branch and program that are still offered", async () => {
    const enquiry = await makeEnquiry(ids.alpha, {
      branchId: ids.north,
      programId: ids.school,
    });
    const { id } = await convertEnquiry(handle.db, owner, enquiry);
    const application = await getApplication(handle.db, owner, id);
    expect(application.enquiryId).toBe(enquiry);
    expect(application.branchProgramId).toBe(ids.pNorthSchool);
    expect(application.applicantName).toMatch(/^Enquiry Child/);
    await expect(
      convertEnquiry(handle.db, owner, enquiry),
    ).rejects.toBeInstanceOf(ApplicationAlreadyExistsError);
    expect(
      (
        await sql("select status from admission_enquiries where id = $1", [
          enquiry,
        ])
      )[0],
    ).toEqual({ status: "new" });
  });

  it("does not convert spam, and enquiries outside a person's branches look like they do not exist", async () => {
    const spam = await makeEnquiry(ids.alpha, { status: "spam" });
    await expect(convertEnquiry(handle.db, owner, spam)).rejects.toThrow(
      /spam/,
    );
    const noBranch = await makeEnquiry(ids.alpha);
    await expect(
      convertEnquiry(handle.db, assistantNorth, noBranch),
    ).rejects.toThrow(/not found/);
    const south = await makeEnquiry(ids.alpha, { branchId: ids.south });
    await expect(
      convertEnquiry(handle.db, assistantNorth, south),
    ).rejects.toThrow(/not found/);
    const foreign = await makeEnquiry(ids.beta);
    await expect(convertEnquiry(handle.db, owner, foreign)).rejects.toThrow(
      /not found/,
    );
  });

  it("the database refuses an application pointing at another institute's enquiry", async () => {
    const foreign = await makeEnquiry(ids.beta);
    await expect(
      sql(
        "insert into admission_applications (tenant_id, enquiry_id, applicant_name, guardian_name, guardian_phone) values ($1, $2, 'X', 'Y', '9000012345')",
        [ids.alpha, foreign],
      ),
    ).rejects.toThrow(/tenant_enquiry_fk/);
  });
});

describe("document checklist", () => {
  it("starts with the standard list pending, records who verified, and clears it when changed", async () => {
    const { id } = await createApplication(handle.db, owner, details());
    const start = await listDocuments(handle.db, owner, id);
    expect(start).toHaveLength(5);
    expect(start.every((d) => d.status === "pending")).toBe(true);
    await setDocumentStatus(handle.db, owner, id, {
      documentType: "birth_certificate",
      status: "verified",
    });
    await setDocumentStatus(handle.db, owner, id, {
      documentType: "passport_photo",
      status: "waived",
    });
    let docs = await listDocuments(handle.db, owner, id);
    expect(
      docs.find((d) => d.documentType === "birth_certificate")!.verifiedAt,
    ).toBeInstanceOf(Date);
    await setDocumentStatus(handle.db, owner, id, {
      documentType: "birth_certificate",
      status: "received",
    });
    docs = await listDocuments(handle.db, owner, id);
    expect(
      docs.find((d) => d.documentType === "birth_certificate")!.verifiedAt,
    ).toBeNull();
    await expect(
      setDocumentStatus(handle.db, owner, id, {
        documentType: "nope" as never,
        status: "verified",
      }),
    ).rejects.toBeInstanceOf(ZodError);
    await expect(
      sql(
        "update admission_documents set status = 'verified' where application_id = $1 and document_type = 'address_proof'",
        [id],
      ),
    ).rejects.toThrow(/verification_complete/);
  });

  it("cannot be changed once the application is closed", async () => {
    const id = await approved(ids.pNorthSchool);
    await withdrawApplication(handle.db, owner, id, "no longer needed");
    await expect(
      setDocumentStatus(handle.db, owner, id, {
        documentType: "birth_certificate",
        status: "received",
      }),
    ).rejects.toBeInstanceOf(InvalidApplicationStepError);
  });
});

describe("enrollment status and history", () => {
  it("records every change in an append-only history", async () => {
    const e = await enrolled(ids.pNorthSchool);
    await expect(
      setEnrollmentStatus(handle.db, owner, e.enrollmentId, "withdrawn", ""),
    ).rejects.toBeInstanceOf(ZodError);
    await setEnrollmentStatus(
      handle.db,
      owner,
      e.enrollmentId,
      "withdrawn",
      "left the area",
    );
    await expect(
      setEnrollmentStatus(
        handle.db,
        owner,
        e.enrollmentId,
        "completed",
        "done",
      ),
    ).rejects.toBeInstanceOf(InvalidEnrollmentChangeError);
    await setEnrollmentStatus(
      handle.db,
      owner,
      e.enrollmentId,
      "active",
      "came back",
    );
    const history = await listEnrollmentHistory(
      handle.db,
      owner,
      e.enrollmentId,
    );
    expect(history.map((h) => [h.fromStatus, h.toStatus])).toEqual([
      [null, "active"],
      ["active", "withdrawn"],
      ["withdrawn", "active"],
    ]);
    await expect(
      sql(
        "update enrollment_history set reason = 'x1x' where enrollment_id = $1",
        [e.enrollmentId],
      ),
    ).rejects.toThrow(/append-only/);
    await expect(
      sql("delete from enrollment_history where enrollment_id = $1", [
        e.enrollmentId,
      ]),
    ).rejects.toThrow(/append-only/);
    await expect(sql("truncate enrollment_history")).rejects.toThrow(
      /append-only/,
    );
  });

  it("cannot be moved to another student or branch-program", async () => {
    const a = await enrolled(ids.pNorthSchool);
    const b = await enrolled(ids.pNorthSchool);
    await expect(
      sql("update student_enrollments set student_id = $1 where id = $2", [
        b.studentId,
        a.enrollmentId,
      ]),
    ).rejects.toThrow(/cannot be moved/);
    await expect(
      sql(
        "update student_enrollments set branch_program_id = $1, branch_id = $2 where id = $3",
        [ids.pSouthCoaching, ids.south, a.enrollmentId],
      ),
    ).rejects.toThrow(/cannot be moved/);
  });

  it("needs its own permission", async () => {
    const e = await enrolled(ids.pNorthSchool);
    await expect(
      setEnrollmentStatus(
        handle.db,
        principal,
        e.enrollmentId,
        "withdrawn",
        "no reason",
      ),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      setEnrollmentStatus(
        handle.db,
        ownerBeta,
        e.enrollmentId,
        "withdrawn",
        "no reason",
      ),
    ).rejects.toBeInstanceOf(EnrollmentNotFoundError);
  });
});

describe("branch scope and institute isolation", () => {
  it("shows a branch-limited person only their branch's applications, and students once enrolled there", async () => {
    const mine = await ready(
      ids.pNorthSchool,
      { branchId: ids.north },
      assistantNorth,
    );
    const theirs = await ready(ids.pSouthCoaching);
    const list = await listApplications(handle.db, assistantNorth, {});
    const seen = new Set(list.items.map((i) => i.id));
    expect(seen.has(mine)).toBe(true);
    expect(seen.has(theirs)).toBe(false);
    await expect(
      getApplication(handle.db, assistantNorth, theirs),
    ).rejects.toBeInstanceOf(ApplicationNotFoundError);
    await expect(
      submitApplication(handle.db, assistantNorth, theirs),
    ).rejects.toBeInstanceOf(ApplicationNotFoundError);
    await expect(
      selectBranchProgram(handle.db, assistantNorth, mine, ids.pSouthCoaching),
    ).rejects.toBeInstanceOf(BranchProgramUnavailableError);
    await expect(
      createApplication(handle.db, assistantNorth, details()),
    ).rejects.toBeInstanceOf(BranchProgramUnavailableError);
    await expect(
      createApplication(
        handle.db,
        assistantNorth,
        details({ branchId: ids.south }),
      ),
    ).rejects.toBeInstanceOf(BranchProgramUnavailableError);

    const north = await enrolled(ids.pNorthSchool);
    const south = await enrolled(ids.pSouthCoaching);
    const students = (await listStudents(handle.db, assistantNorth)).items.map(
      (s) => s.id,
    );
    expect(students).toContain(north.studentId);
    expect(students).not.toContain(south.studentId);
    await expect(
      getStudent(handle.db, assistantNorth, south.studentId),
    ).rejects.toBeInstanceOf(StudentNotFoundError);
    await expect(
      listEnrollmentsForStudent(handle.db, assistantNorth, south.studentId),
    ).rejects.toBeInstanceOf(StudentNotFoundError);
    // A student with no enrollment stays hidden from a limited person.
    const bare = await createStudent(handle.db, owner, {
      fullName: "Not Enrolled Yet",
    });
    expect(
      (await listStudents(handle.db, assistantNorth)).items.map((s) => s.id),
    ).not.toContain(bare.id);
  });

  it("only shows duplicates a limited person is allowed to see", async () => {
    const south = await enrolled(ids.pSouthCoaching, {
      applicantName: "Hidden Twin",
    });
    const { id } = await createApplication(
      handle.db,
      assistantNorth,
      details({ applicantName: "Hidden Twin", branchId: ids.north }),
    );
    expect(await findPossibleDuplicates(handle.db, assistantNorth, id)).toEqual(
      [],
    );
    await expect(
      linkExistingStudent(handle.db, assistantNorth, id, south.studentId),
    ).rejects.toBeInstanceOf(StudentNotFoundError);
    expect(
      (await findPossibleDuplicates(handle.db, owner, id)).map(
        (d) => d.studentId,
      ),
    ).toEqual([south.studentId]);
  });

  it("keeps institutes apart", async () => {
    const id = await ready(ids.pNorthSchool);
    await expect(
      getApplication(handle.db, ownerBeta, id),
    ).rejects.toBeInstanceOf(ApplicationNotFoundError);
    await expect(
      submitApplication(handle.db, ownerBeta, id),
    ).rejects.toBeInstanceOf(ApplicationNotFoundError);
    const betaApp = await createApplication(handle.db, ownerBeta, details());
    const { studentId } = await enrolled(ids.pNorthSchool);
    await expect(
      linkExistingStudent(handle.db, ownerBeta, betaApp.id, studentId),
    ).rejects.toBeInstanceOf(StudentNotFoundError);
    await expect(
      sql(
        "update admission_applications set student_id = $1, duplicate_review_status = 'linked_existing', duplicate_reviewed_by_user_id = (select id from users limit 1), duplicate_reviewed_at = now() where id = $2",
        [studentId, betaApp.id],
      ),
    ).rejects.toThrow(/tenant_student_fk/);
  });
});

describe("activity log", () => {
  it("records each step with ids and statuses, and never a name, phone number or date of birth", async () => {
    const e = await enrolled(ids.pNorthSchool, {
      applicantName: "Zebulon Quux",
      guardianName: "Quux Parent",
      guardianPhone: "77777 66666",
      dateOfBirth: "2011-11-11",
    });
    await setEnrollmentStatus(
      handle.db,
      owner,
      e.enrollmentId,
      "completed",
      "finished the year",
    );
    const rows = await sql<{ action: string; blob: string }>(
      "select action, concat_ws(' ', previous_values::text, new_values::text, reason) as blob from audit_logs where tenant_id = $1 and (action like 'admission_%' or action like 'enrollment.%' or action like 'student.%')",
      [ids.alpha],
    );
    const actions = new Set(rows.map((r) => r.action));
    for (const action of [
      "admission_application.created",
      "admission_application.duplicate_reviewed",
      "admission_application.program_selected",
      "admission_application.status_changed",
      "enrollment.activated",
      "enrollment.status_changed",
      "student.created",
      "student.admission_number_issued",
    ]) {
      expect(actions.has(action)).toBe(true);
    }
    const everything = rows.map((r) => r.blob).join("\n");
    for (const secret of ["Zebulon", "Quux", "77777", "2011-11-11"]) {
      expect(everything).not.toContain(secret);
    }
  });
});
