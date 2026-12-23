import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { createDb, type DbHandle } from "@/lib/db";
import {
  assignEnrollmentToBatch,
  createBatch,
  createCourse,
  linkSubjectToCourse,
} from "@/modules/academics-coaching";
import {
  createAcademicYear,
  createSchoolClass,
  createSchoolSection,
  createSubject,
  placeEnrollmentInSection,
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
import { shiftDay } from "@/modules/attendance";
import { MockStorage } from "@/integrations/storage/mock";
import {
  signedFileLink,
  storeFile,
  UploadRejectedError,
} from "@/modules/files/files";
import {
  archiveLearningItem,
  createLearningItem,
  getStaffLearningItem,
  guardianLearningFileLink,
  LearningGroupUnavailableError,
  LearningItemNotFoundError,
  LearningItemStateError,
  listLearningForGuardian,
  listLearningGroupChoices,
  listStaffLearningItems,
  publishLearningItem,
  staffLearningFileLink,
} from "@/modules/learning";
import { setEnrollmentGuardianVisibility } from "@/modules/students/enrollments";
import { createGuardian } from "@/modules/students/guardians";
import { linkGuardian } from "@/modules/students/links";
import { verifyLink } from "@/modules/students/links";
import { listMyLearning, myLearningFileLink } from "@/modules/parent-portal";
import { createGuardianPortalAccess } from "@/modules/students/portal-access";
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
  assignStaffToBranchProgram,
  assignTeacher,
  createStaff,
  institutionToday,
  linkStaffAccount,
} from "@/modules/staff";
import { templateClause } from "./template-db";

/**
 * Phase 23 acceptance tests on a real, throwaway PostgreSQL database: private stored files (23A.1), homework and
 * resources with their audiences (23A.2), screens' services (23B.1) and the parent view and download (23B.2).
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_p23_${process.pid}_${Date.now()}`;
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
let principal: AccessContext; // manage, approve, publish; all branches
let coordinatorNorth: AccessContext; // manage, approve; north only
let teacherA: AccessContext; // maths in 5A, physics in the evening batch, class teacher of 5B
let teacherB: AccessContext; // maths in 5B
let accountant: AccessContext; // no exam permission
let TODAY: string;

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
async function enrol(pairId: string, context = owner) {
  const { id } = await createApplication(handle.db, context, {
    applicantName: `Phase23 Child ${String(++child).padStart(2, "0")}`,
    dateOfBirth: "2014-06-30",
    guardianName: `Phase23 Guardian ${child}`,
    guardianPhone: "90000 12345",
  });
  await confirmNewStudent(handle.db, context, id);
  await selectBranchProgram(handle.db, context, id, pairId);
  await submitApplication(handle.db, context, id);
  await approveApplication(handle.db, context, id);
  const { enrollmentId } = await activateApplication(handle.db, context, id);
  const [row] = await sql<{ student_id: string }>(
    "select student_id from student_enrollments where id = $1",
    [enrollmentId],
  );
  return { enrollmentId, studentId: row!.student_id };
}

async function teacher(
  email: string,
  name: string,
  assignments: {
    kind: "class_teacher" | "subject_teacher";
    sectionId?: string;
    batchId?: string;
    subjectId?: string;
  }[],
) {
  const context = await contextOf(
    await member(ids.alpha, email, "teacher"),
    ids.alpha,
  );
  const { id: staffId } = await createStaff(handle.db, owner, {
    fullName: name,
    homeBranchId: ids.north,
    employmentStatus: "active",
  });
  await linkStaffAccount(handle.db, owner, staffId, context.membershipId);
  for (const pair of [ids.pNorthSchool, ids.pNorthCoaching]) {
    await assignStaffToBranchProgram(handle.db, owner, {
      staffId,
      branchProgramId: pair!,
      startsOn: shiftDay(TODAY, -90),
    });
  }
  for (const a of assignments) {
    await assignTeacher(handle.db, owner, {
      staffId,
      ...a,
      startsOn: shiftDay(TODAY, -60),
    });
  }
  return context;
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
  TODAY = await institutionToday(handle.db, ids.alpha);

  const branch = async (code: string, name: string) =>
    (await createBranch(handle.db, owner, { code, name })).id;
  ids.north = await branch("north", "North");
  ids.south = await branch("south", "South");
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
  const offer = async (branchId: string, programId: string) =>
    (await offerProgramAtBranch(handle.db, owner, { branchId, programId })).id;
  ids.pNorthSchool = await offer(ids.north, ids.school);
  ids.pSouthSchool = await offer(ids.south, ids.school);
  ids.pNorthCoaching = await offer(ids.north, ids.coaching);
  ids.year = (
    await createAcademicYear(handle.db, owner, {
      name: "Current year",
      startsOn: shiftDay(TODAY, -100),
      endsOn: shiftDay(TODAY, 200),
    })
  ).id;
  const schoolClass = async (pair: string, name: string) =>
    (await createSchoolClass(handle.db, owner, { branchProgramId: pair, name }))
      .id;
  ids.class5North = await schoolClass(ids.pNorthSchool, "Class 5");
  ids.class5South = await schoolClass(ids.pSouthSchool, "Class 5");
  const section = async (classId: string, name: string) =>
    (
      await createSchoolSection(handle.db, owner, {
        classId,
        academicYearId: ids.year,
        name,
      })
    ).id;
  ids.sec5A = await section(ids.class5North, "A");
  ids.sec5B = await section(ids.class5North, "B");
  ids.secSouth = await section(ids.class5South, "A");
  const subject = async (pair: string, name: string) =>
    (await createSubject(handle.db, owner, { branchProgramId: pair, name })).id;
  ids.maths = await subject(ids.pNorthSchool, "Mathematics");
  ids.science = await subject(ids.pNorthSchool, "Science");
  ids.mathsSouth = await subject(ids.pSouthSchool, "Mathematics");
  ids.physics = await subject(ids.pNorthCoaching, "Physics");
  ids.chemistry = await subject(ids.pNorthCoaching, "Chemistry");
  ids.course = (
    await createCourse(handle.db, owner, {
      branchProgramId: ids.pNorthCoaching,
      name: "JEE Foundation",
    })
  ).id;
  await linkSubjectToCourse(handle.db, owner, ids.course, ids.physics);
  ids.evening = (
    await createBatch(handle.db, owner, {
      courseId: ids.course,
      name: "Evening",
      slots: [{ weekday: 1, startsAt: "16:00", endsAt: "17:30" }],
    })
  ).id;

  principal = await contextOf(
    await member(ids.alpha, "principal@example.in", "principal"),
    ids.alpha,
  );
  const coordinatorId = await member(
    ids.alpha,
    "coord-north@example.in",
    "branch_coordinator",
  );
  await setBranchScopeUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: coordinatorId, branchIds: [ids.north] },
    script,
  );
  coordinatorNorth = await contextOf(coordinatorId, ids.alpha);
  accountant = await contextOf(
    await member(ids.alpha, "accounts@example.in", "accountant"),
    ids.alpha,
  );
  teacherA = await teacher("teacher-a@example.in", "Teacher A", [
    { kind: "subject_teacher", sectionId: ids.sec5A, subjectId: ids.maths },
    { kind: "subject_teacher", batchId: ids.evening, subjectId: ids.physics },
    { kind: "class_teacher", sectionId: ids.sec5B },
  ]);
  teacherB = await teacher("teacher-b@example.in", "Teacher B", [
    { kind: "subject_teacher", sectionId: ids.sec5B, subjectId: ids.maths },
  ]);
}, 180_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

// ---------------------------------------------------------------- 23A.1

const storage = new MockStorage("phase23-test-secret");
const pdfBytes = new TextEncoder().encode("%PDF-1.7\nphase 23 test file\n");

describe("private stored files (23A.1)", () => {
  it("stores a validated file under the tenant prefix and audits it", async () => {
    const stored = await storeFile(handle.db, storage, owner, {
      purpose: "homework",
      name: "../Chapter 3 worksheet.pdf",
      bytes: pdfBytes,
    });
    expect(stored).toMatchObject({
      fileName: "Chapter 3 worksheet.pdf",
      contentType: "application/pdf",
      sizeBytes: pdfBytes.byteLength,
    });
    const [row] = await sql<{ storage_key: string }>(
      "select storage_key from stored_files where id = $1",
      [stored.id],
    );
    expect(row!.storage_key.startsWith(`tenants/${ids.alpha}/homework/`)).toBe(
      true,
    );
    expect(row!.storage_key).not.toContain("Chapter");
    expect(storage.has(row!.storage_key)).toBe(true);
    ids.file = stored.id;
    const [audit] = await sql<{ action: string }>(
      "select action from audit_logs where resource_id = $1",
      [stored.id],
    );
    expect(audit?.action).toBe("file.uploaded");
  });

  it("refuses the wrong type and stores nothing", async () => {
    const before = await sql<{ n: number }>(
      "select count(*)::int as n from stored_files",
    );
    await expect(
      storeFile(handle.db, storage, owner, {
        purpose: "homework",
        name: "virus.pdf",
        bytes: new TextEncoder().encode("MZ not a pdf"),
      }),
    ).rejects.toBeInstanceOf(UploadRejectedError);
    const after = await sql<{ n: number }>(
      "select count(*)::int as n from stored_files",
    );
    expect(after[0]!.n).toBe(before[0]!.n);
  });

  it("signs links only for the same institute's files, and they expire", async () => {
    const link = await signedFileLink(
      handle.db,
      storage,
      owner,
      ids.file!,
      "test",
    );
    expect(link).toMatch(/^\/api\/storage\/mock\?/);
    expect(
      storage.open(new URL(link!, "http://localhost").searchParams),
    ).not.toBeNull();
    expect(
      await signedFileLink(handle.db, storage, ownerBeta, ids.file!, "test"),
    ).toBeNull();
    const expired = new MockStorage(
      "phase23-test-secret",
      () => new Date(Date.now() + 301_000),
    );
    expect(
      expired.open(new URL(link!, "http://localhost").searchParams),
    ).toBeNull();
  });

  it("the database refuses keys outside the tenant and any change", async () => {
    await expect(
      sql(
        `insert into stored_files (tenant_id, storage_key, purpose, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
         values ($1, $2, 'homework', 'a.pdf', 'application/pdf', 10, repeat('a', 64), $3)`,
        [ids.alpha, `tenants/${ids.beta}/homework/x.pdf`, owner.userId],
      ),
    ).rejects.toMatchObject({ constraint: "stored_files_key_in_tenant" });
    await expect(
      sql("update stored_files set file_name = 'x.pdf' where id = $1", [
        ids.file,
      ]),
    ).rejects.toMatchObject({ constraint: "stored_files_frozen" });
    await expect(
      sql("delete from stored_files where id = $1", [ids.file]),
    ).rejects.toMatchObject({ constraint: "stored_files_frozen" });
  });
});

// ---------------------------------------------------------------- 23A.2

const kids = {} as Record<string, { enrollmentId: string; studentId: string }>;
const parents = {} as Record<string, string>;
const items = {} as Record<string, string>;
let parentCount = 0;

async function guardianOf(
  studentId: string,
  areas: ("homework" | "notices" | "attendance")[] = ["homework"],
  verified = true,
  context = owner,
) {
  const { id: guardianId } = await createGuardian(handle.db, context, {
    fullName: `Phase23 Parent ${++parentCount}`,
    phone: "90000 54321",
  });
  const { id: linkId } = await linkGuardian(handle.db, context, {
    studentId,
    guardianId,
    details: {
      relationshipType: "mother",
      isPrimaryContact: false,
      mayReceiveMessages: false,
      permittedAccess: areas,
    },
  });
  if (verified) await verifyLink(handle.db, context, linkId, "in_person");
  return guardianId;
}

const visible = async (guardianId: string, tenantId = ids.alpha) =>
  (await listLearningForGuardian(handle.db, tenantId, guardianId)).map(
    (i) => i.id,
  );

describe("homework and resources with their audiences (23A.2)", () => {
  beforeAll(async () => {
    for (const [key, sectionId] of [
      ["a", ids.sec5A],
      ["b", ids.sec5B],
      ["hidden", ids.sec5A],
      ["south", ids.secSouth],
    ] as const) {
      const pair = key === "south" ? ids.pSouthSchool : ids.pNorthSchool;
      kids[key] = await enrol(pair!);
      await placeEnrollmentInSection(handle.db, owner, {
        enrollmentId: kids[key]!.enrollmentId,
        sectionId: sectionId!,
      });
    }
    kids.evening = await enrol(ids.pNorthCoaching!);
    await assignEnrollmentToBatch(handle.db, owner, {
      enrollmentId: kids.evening.enrollmentId,
      batchId: ids.evening!,
    });
    await setEnrollmentGuardianVisibility(
      handle.db,
      owner,
      kids.hidden!.enrollmentId,
      false,
    );
    parents.a = await guardianOf(kids.a!.studentId);
    parents.b = await guardianOf(kids.b!.studentId);
    parents.evening = await guardianOf(kids.evening.studentId);
    parents.noHomework = await guardianOf(kids.a!.studentId, ["notices"]);
    parents.unverified = await guardianOf(
      kids.a!.studentId,
      ["homework"],
      false,
    );
    parents.hidden = await guardianOf(kids.hidden!.studentId);
    parents.south = await guardianOf(kids.south!.studentId);
  }, 120_000);

  it("offers teachers only the groups they teach, reviewers their branches", async () => {
    const keys = async (c: AccessContext) =>
      (await listLearningGroupChoices(handle.db, c)).map((g) => g.key);
    expect((await keys(teacherA)).sort()).toEqual(
      [
        `section:${ids.sec5A}`,
        `section:${ids.sec5B}`,
        `batch:${ids.evening}`,
      ].sort(),
    );
    expect(await keys(teacherB)).toEqual([`section:${ids.sec5B}`]);
    const coordinator = await keys(coordinatorNorth);
    expect(coordinator).toContain(`section:${ids.sec5A}`);
    expect(coordinator).not.toContain(`section:${ids.secSouth}`);
    expect(await keys(accountant)).toEqual([]);
  });

  it("creates items only for permitted groups of one branch-program", async () => {
    const homework = {
      kind: "homework" as const,
      title: "Fractions worksheet",
      body: "Do exercise 3.2, questions 1 to 10.",
      dueOn: "2026-12-20",
      groups: [{ sectionId: ids.sec5A! }],
    };
    await expect(
      createLearningItem(handle.db, storage, teacherB, homework),
    ).rejects.toBeInstanceOf(LearningGroupUnavailableError);
    await expect(
      createLearningItem(handle.db, storage, teacherA, {
        ...homework,
        groups: [{ sectionId: ids.sec5A! }, { batchId: ids.evening! }],
      }),
    ).rejects.toBeInstanceOf(LearningGroupUnavailableError);
    await expect(
      createLearningItem(handle.db, storage, coordinatorNorth, {
        ...homework,
        groups: [{ sectionId: ids.secSouth! }],
      }),
    ).rejects.toBeInstanceOf(LearningGroupUnavailableError);
    await expect(
      createLearningItem(handle.db, storage, accountant, homework),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      createLearningItem(handle.db, storage, teacherA, {
        ...homework,
        kind: "resource",
        dueOn: "",
      }),
    ).rejects.toBeInstanceOf(LearningItemStateError);
    await expect(
      createLearningItem(handle.db, storage, teacherA, {
        ...homework,
        groups: [],
      }),
    ).rejects.toBeInstanceOf(ZodError);
    await expect(
      createLearningItem(handle.db, storage, teacherA, {
        ...homework,
        subjectId: ids.physics,
      }),
    ).rejects.toThrow(/subject/);

    items.hw = (
      await createLearningItem(handle.db, storage, teacherA, {
        ...homework,
        subjectId: ids.maths,
        groups: [{ sectionId: ids.sec5A! }, { sectionId: ids.sec5B! }],
        publish: true,
      })
    ).id;
    items.resource = (
      await createLearningItem(
        handle.db,
        storage,
        teacherA,
        {
          kind: "resource",
          title: "Motion notes",
          body: "",
          groups: [{ batchId: ids.evening! }],
          publish: true,
        },
        { name: "motion.pdf", bytes: pdfBytes },
      )
    ).id;
    items.draft = (
      await createLearningItem(handle.db, storage, teacherA, {
        ...homework,
        title: "Draft homework",
      })
    ).id;
    items.south = (
      await createLearningItem(handle.db, storage, principal, {
        ...homework,
        title: "South homework",
        groups: [{ sectionId: ids.secSouth! }],
        publish: true,
      })
    ).id;
  });

  it("shows guardians only published items of their children's groups through homework links", async () => {
    expect(await visible(parents.a!)).toEqual([items.hw]);
    expect(await visible(parents.b!)).toEqual([items.hw]);
    expect(await visible(parents.evening!)).toEqual([items.resource]);
    expect(await visible(parents.south!)).toEqual([items.south]);
    for (const nobody of [
      parents.noHomework,
      parents.unverified,
      parents.hidden,
    ])
      expect(await visible(nobody!)).toEqual([]);
    expect(await visible(parents.a!, ids.beta)).toEqual([]);
    const [shown] = await listLearningForGuardian(
      handle.db,
      ids.alpha,
      parents.a!,
    );
    expect(shown).toMatchObject({
      title: "Fractions worksheet",
      subjectName: "Mathematics",
      dueOn: "2026-12-20",
      hasFile: false,
    });
    expect(shown!.children).toHaveLength(1);
    // Publishing the draft makes it appear; archiving takes it away.
    await publishLearningItem(handle.db, teacherA, items.draft!);
    expect(await visible(parents.a!)).toContain(items.draft);
    await archiveLearningItem(handle.db, coordinatorNorth, items.draft!);
    expect(await visible(parents.a!)).not.toContain(items.draft);
  });

  it("gives file links only to guardians and staff who may see the item", async () => {
    const scope = (guardianId: string) => ({
      tenantId: ids.alpha!,
      guardianId,
      userId: owner.userId,
    });
    expect(
      await guardianLearningFileLink(
        handle.db,
        storage,
        scope(parents.evening!),
        items.resource!,
      ),
    ).toMatch(/^\/api\/storage\/mock\?/);
    for (const g of [parents.a, parents.noHomework, parents.unverified])
      expect(
        await guardianLearningFileLink(
          handle.db,
          storage,
          scope(g!),
          items.resource!,
        ),
      ).toBeNull();
    expect(
      await guardianLearningFileLink(
        handle.db,
        storage,
        scope(parents.evening!),
        "nope",
      ),
    ).toBeNull();
    expect(
      await staffLearningFileLink(
        handle.db,
        storage,
        teacherA,
        items.resource!,
      ),
    ).not.toBeNull();
    expect(
      await staffLearningFileLink(
        handle.db,
        storage,
        teacherB,
        items.resource!,
      ),
    ).toBeNull();
    expect(
      await staffLearningFileLink(
        handle.db,
        storage,
        ownerBeta,
        items.resource!,
      ),
    ).toBeNull();
  });

  it("lets staff read only their own, their groups' or (reviewers) their branches' items", async () => {
    const ids_ = async (c: AccessContext) =>
      (await listStaffLearningItems(handle.db, c)).map((i) => i.id);
    expect(await ids_(teacherB)).toEqual([items.hw]);
    expect((await ids_(coordinatorNorth)).sort()).toEqual(
      [items.hw, items.resource].sort(),
    );
    expect(await ids_(principal)).toContain(items.south);
    expect(await ids_(ownerBeta)).toEqual([]);
    expect(
      await getStaffLearningItem(handle.db, teacherB, items.resource!),
    ).toBeNull();
    expect(
      (await getStaffLearningItem(handle.db, teacherB, items.hw!))?.canChange,
    ).toBe(false);
    await expect(
      archiveLearningItem(handle.db, teacherB, items.hw!),
    ).rejects.toBeInstanceOf(LearningItemNotFoundError);
    await expect(
      listStaffLearningItems(handle.db, accountant),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("the database freezes published items and their audiences", async () => {
    await expect(
      sql("update learning_items set title = 'changed' where id = $1", [
        items.hw,
      ]),
    ).rejects.toMatchObject({ constraint: "learning_items_published_frozen" });
    await expect(
      sql("delete from learning_items where id = $1", [items.hw]),
    ).rejects.toMatchObject({ constraint: "learning_items_never_deleted" });
    await expect(
      sql(
        "update learning_items set status = 'draft', published_by_user_id = null, published_at = null where id = $1",
        [items.hw],
      ),
    ).rejects.toMatchObject({
      constraint: "learning_items_transition_invalid",
    });
    await expect(
      sql("delete from resource_assignments where item_id = $1", [items.hw]),
    ).rejects.toMatchObject({ constraint: "resource_assignments_frozen" });
    const [bare] = await sql<{ id: string }>(
      `insert into learning_items (tenant_id, kind, branch_program_id, branch_id, title, body, created_by_user_id)
       values ($1, 'homework', $2, $3, 'No audience', 'text', $4) returning id`,
      [ids.alpha, ids.pNorthSchool, ids.north, owner.userId],
    );
    await expect(
      sql(
        "update learning_items set status = 'published', published_by_user_id = $2, published_at = now() where id = $1",
        [bare!.id, owner.userId],
      ),
    ).rejects.toMatchObject({ constraint: "learning_items_needs_audience" });
    await expect(
      sql(
        `insert into resource_assignments (tenant_id, item_id, branch_program_id, branch_id, batch_id)
         values ($1, $2, $3, $4, $5)`,
        [ids.alpha, bare!.id, ids.pNorthSchool, ids.north, ids.evening],
      ),
    ).rejects.toMatchObject({ constraint: "resource_assignments_batch_pair" });
    const actions = await sql<{ action: string }>(
      "select action from audit_logs where resource_id = $1 order by created_at",
      [items.draft],
    );
    expect(actions.map((a) => a.action)).toEqual([
      "learning_item.created",
      "learning_item.published",
      "learning_item.archived",
    ]);
  });
});

describe("teacher screens' services (23B.1)", () => {
  it("refuses a disguised file and creates nothing", async () => {
    const count = async () =>
      (
        await sql<{ n: number }>(
          "select count(*)::int as n from learning_items where tenant_id = $1",
          [ids.alpha],
        )
      )[0]!.n;
    const before = await count();
    await expect(
      createLearningItem(
        handle.db,
        storage,
        teacherA,
        {
          kind: "resource",
          title: "Not really a PDF",
          groups: [{ batchId: ids.evening! }],
        },
        { name: "notes.pdf", bytes: new TextEncoder().encode("<script>") },
      ),
    ).rejects.toBeInstanceOf(UploadRejectedError);
    expect(await count()).toBe(before);
  });
});

let portalCount = 0;
async function signInAs(guardianId: string) {
  const email = `p23.parent.${++portalCount}@example.in`;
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

describe("parent view and signed download (23B.2)", () => {
  it("a signed-in parent sees their children's items and opens only those files", async () => {
    const evening = await signInAs(parents.evening!);
    const a = await signInAs(parents.a!);
    expect((await listMyLearning(handle.db, evening)).map((i) => i.id)).toEqual(
      [items.resource],
    );
    expect((await listMyLearning(handle.db, a)).map((i) => i.id)).toEqual([
      items.hw,
    ]);
    const link = await myLearningFileLink(
      handle.db,
      storage,
      evening,
      items.resource!,
    );
    expect(link).not.toBeNull();
    const opened = storage.open(
      new URL(link!, "http://localhost").searchParams,
    );
    expect(opened?.name).toBe("motion.pdf");
    expect(
      await myLearningFileLink(handle.db, storage, a, items.resource!),
    ).toBeNull();
    // Staff (not guardians here) get nothing from the parent functions.
    expect(await listMyLearning(handle.db, owner)).toEqual([]);
    await expect(listMyLearning(handle.db, teacherA)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    const downloads = await sql<{ n: number }>(
      "select count(*)::int as n from audit_logs where action = 'file.downloaded' and actor_user_id = $1",
      [evening.userId],
    );
    expect(downloads[0]!.n).toBe(1);
  });
});
