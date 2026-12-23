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
import {
  AttendanceNoChangeError,
  AttendanceRecordNotFoundError,
  AttendanceSessionNotSubmittedError,
  correctAttendanceMark,
  listSessionCorrections,
  listSubmittedSessions,
  AttendanceFutureDateError,
  AttendanceGroupUnavailableError,
  AttendanceIncompleteError,
  AttendanceNotOnRosterError,
  AttendanceSessionNotFoundError,
  AttendanceSessionSubmittedError,
  getAttendanceSheet,
  listMyAttendanceGroups,
  listMyRecentSessions,
  openAttendanceSession,
  saveAttendanceDraft,
  shiftDay,
  submitAttendanceSession,
} from "@/modules/attendance";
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
  endTeacherAssignment,
  institutionToday,
  linkStaffAccount,
} from "@/modules/staff";
import { templateClause } from "./template-db";

/**
 * Phase 20 acceptance tests on a real, throwaway PostgreSQL database: what the database refuses on raw SQL, the
 * teacher scope matrix, and draft versus submitted.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_att_${process.pid}_${Date.now()}`;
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
let principal: AccessContext; // attendance.review, all branches
let coordinatorSouth: AccessContext; // attendance.review, limited to south
let teacherA: AccessContext; // class teacher of north 5A, physics in the evening batch
let teacherB: AccessContext; // teaches nothing
let teacherEnded: AccessContext; // north 5A until ten days ago
let accountant: AccessContext; // no attendance permission at all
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
async function enrol(pairId: string) {
  const { id } = await createApplication(handle.db, owner, {
    applicantName: `Attendance Child ${String(++child).padStart(2, "0")}`,
    dateOfBirth: "2014-06-30",
    guardianName: `Attendance Guardian ${child}`,
    guardianPhone: "90000 12345",
  });
  await confirmNewStudent(handle.db, owner, id);
  await selectBranchProgram(handle.db, owner, id, pairId);
  await submitApplication(handle.db, owner, id);
  await approveApplication(handle.db, owner, id);
  const { enrollmentId } = await activateApplication(handle.db, owner, id);
  const [row] = await sql<{ student_id: string }>(
    "select student_id from student_enrollments where id = $1",
    [enrollmentId],
  );
  return { enrollmentId, studentId: row!.student_id };
}
const placeIn = (enrollmentId: string, sectionId: string) =>
  placeEnrollmentInSection(handle.db, owner, { enrollmentId, sectionId });

async function teacher(context: AccessContext, branchProgramId: string) {
  const { id } = await createStaff(handle.db, owner, {
    fullName: `Teacher ${Math.random().toString(36).slice(2, 8)}`,
    homeBranchId: ids.north,
    employmentStatus: "active",
  });
  await linkStaffAccount(handle.db, owner, id, context.membershipId);
  await assignStaffToBranchProgram(handle.db, owner, {
    staffId: id,
    branchProgramId,
    startsOn: shiftDay(TODAY, -90),
  });
  return id;
}

const section = () => ({ sectionId: ids.secA });
const school: Record<string, string> = {};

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
  ids.pSouthSchool = (
    await offerProgramAtBranch(handle.db, owner, {
      branchId: ids.south,
      programId: ids.school,
    })
  ).id;
  ids.pNorthCoaching = (
    await offerProgramAtBranch(handle.db, owner, {
      branchId: ids.north,
      programId: ids.coaching,
    })
  ).id;
  ids.year = (
    await createAcademicYear(handle.db, owner, {
      name: "Current year",
      startsOn: shiftDay(TODAY, -100),
      endsOn: shiftDay(TODAY, 200),
    })
  ).id;
  const classNorth = (
    await createSchoolClass(handle.db, owner, {
      branchProgramId: ids.pNorthSchool,
      name: "Class 5",
    })
  ).id;
  const classSouth = (
    await createSchoolClass(handle.db, owner, {
      branchProgramId: ids.pSouthSchool,
      name: "Class 5",
    })
  ).id;
  ids.secA = (
    await createSchoolSection(handle.db, owner, {
      classId: classNorth,
      academicYearId: ids.year,
      name: "A",
    })
  ).id;
  ids.secB = (
    await createSchoolSection(handle.db, owner, {
      classId: classNorth,
      academicYearId: ids.year,
      name: "B",
    })
  ).id;
  ids.secSouth = (
    await createSchoolSection(handle.db, owner, {
      classId: classSouth,
      academicYearId: ids.year,
      name: "A",
    })
  ).id;
  ids.physics = (
    await createSubject(handle.db, owner, {
      branchProgramId: ids.pNorthCoaching,
      name: "Physics",
    })
  ).id;
  ids.course = (
    await createCourse(handle.db, owner, {
      branchProgramId: ids.pNorthCoaching,
      name: "JEE Foundation",
    })
  ).id;
  await linkSubjectToCourse(handle.db, owner, ids.course, ids.physics);
  ids.batch = (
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
    "coord-south@example.in",
    "branch_coordinator",
  );
  await setBranchScopeUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: coordinatorId, branchIds: [ids.south] },
    script,
  );
  coordinatorSouth = await contextOf(coordinatorId, ids.alpha);
  teacherA = await contextOf(
    await member(ids.alpha, "teacher-a@example.in", "teacher"),
    ids.alpha,
  );
  teacherB = await contextOf(
    await member(ids.alpha, "teacher-b@example.in", "teacher"),
    ids.alpha,
  );
  teacherEnded = await contextOf(
    await member(ids.alpha, "teacher-ended@example.in", "teacher"),
    ids.alpha,
  );
  accountant = await contextOf(
    await member(ids.alpha, "accounts@example.in", "accountant"),
    ids.alpha,
  );

  const staffA = await teacher(teacherA, ids.pNorthSchool);
  await assignStaffToBranchProgram(handle.db, owner, {
    staffId: staffA,
    branchProgramId: ids.pNorthCoaching,
    startsOn: shiftDay(TODAY, -90),
  });
  await assignTeacher(handle.db, owner, {
    staffId: staffA,
    kind: "class_teacher",
    sectionId: ids.secA,
    startsOn: shiftDay(TODAY, -60),
  });
  await assignTeacher(handle.db, owner, {
    staffId: staffA,
    kind: "subject_teacher",
    batchId: ids.batch,
    subjectId: ids.physics,
    startsOn: shiftDay(TODAY, -60),
  });
  await teacher(teacherB, ids.pNorthSchool);
  const staffEnded = await teacher(teacherEnded, ids.pNorthSchool);
  const ended = await assignTeacher(handle.db, owner, {
    staffId: staffEnded,
    kind: "subject_teacher",
    sectionId: ids.secA,
    subjectId: (
      await createSubject(handle.db, owner, {
        branchProgramId: ids.pNorthSchool,
        name: "Mathematics",
      })
    ).id,
    startsOn: shiftDay(TODAY, -60),
  });
  await endTeacherAssignment(handle.db, owner, ended.id, {
    endsOn: shiftDay(TODAY, -10),
  });

  // Three students in north 5A, one in 5B, two in the evening batch.
  for (const key of ["s1", "s2", "s3"]) {
    const { enrollmentId } = await enrol(ids.pNorthSchool);
    await placeIn(enrollmentId, ids.secA);
    school[key] = enrollmentId;
  }
  school.other = (await enrol(ids.pNorthSchool)).enrollmentId;
  await placeIn(school.other, ids.secB);
  for (const key of ["c1", "c2"]) {
    const { enrollmentId } = await enrol(ids.pNorthCoaching);
    await assignEnrollmentToBatch(handle.db, owner, {
      enrollmentId,
      batchId: ids.batch,
    });
    school[key] = enrollmentId;
  }
}, 180_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

let labelCount = 0;
const nextLabel = () => `Period ${++labelCount}`;
const allPresent = (...keys: string[]) =>
  keys.map((k) => ({ enrollmentId: school[k]!, status: "present" as const }));

async function expectPg(promise: Promise<unknown>, constraint: string) {
  await expect(promise).rejects.toMatchObject({ constraint });
}

describe("attendance tables refuse bad data on raw SQL (20A.1)", () => {
  it("refuses a duplicate session, a duplicate mark, and a coaching enrollment in a school session", async () => {
    const { id } = await openAttendanceSession(handle.db, teacherA, {
      group: section(),
      date: TODAY,
      label: nextLabel(),
    });
    const [session] = await sql<Record<string, string>>(
      "select * from attendance_sessions where id = $1",
      [id],
    );
    await expectPg(
      sql(
        `insert into attendance_sessions (tenant_id, branch_program_id, branch_id, section_id, session_date, session_label, created_by_user_id)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [
          ids.alpha,
          session!.branch_program_id,
          session!.branch_id,
          ids.secA,
          session!.session_date,
          session!.session_label,
          owner.userId,
        ],
      ),
      "attendance_sessions_section_day_label_key",
    );
    const insertMark = (enrollmentId: string, pair: string) =>
      sql(
        `insert into attendance_records (tenant_id, session_id, enrollment_id, branch_program_id, branch_id, status, marked_by_user_id)
         values ($1, $2, $3, $4, $5, 'present', $6)`,
        [ids.alpha, id, enrollmentId, pair, ids.north, owner.userId],
      );
    await insertMark(school.s1!, ids.pNorthSchool);
    await expectPg(
      insertMark(school.s1!, ids.pNorthSchool),
      "attendance_records_session_enrollment_key",
    );
    // The coaching enrollment's own pair does not match the session; claiming the school pair does not match the enrollment.
    await expectPg(
      insertMark(school.c1!, ids.pNorthCoaching),
      "attendance_records_session_fk",
    );
    await expectPg(
      insertMark(school.c1!, ids.pNorthSchool),
      "attendance_records_enrollment_fk",
    );
    // A session needs exactly one group.
    await expectPg(
      sql(
        `insert into attendance_sessions (tenant_id, branch_program_id, branch_id, session_date, session_label, created_by_user_id)
         values ($1, $2, $3, $4, 'Day', $5)`,
        [ids.alpha, ids.pNorthSchool, ids.north, TODAY, owner.userId],
      ),
      "attendance_sessions_one_group",
    );
  });

  it("freezes a submitted session and its marks; nothing is ever deleted", async () => {
    const { id } = await openAttendanceSession(handle.db, teacherA, {
      group: section(),
      date: TODAY,
      label: nextLabel(),
    });
    await submitAttendanceSession(
      handle.db,
      teacherA,
      id,
      allPresent("s1", "s2", "s3"),
    );
    await expectPg(
      sql(
        "update attendance_records set status = 'absent' where session_id = $1",
        [id],
      ),
      "attendance_records_submitted_frozen",
    );
    await expectPg(
      sql(
        `insert into attendance_records (tenant_id, session_id, enrollment_id, branch_program_id, branch_id, status, marked_by_user_id)
         values ($1, $2, $3, $4, $5, 'present', $6)`,
        [
          ids.alpha,
          id,
          school.other,
          ids.pNorthSchool,
          ids.north,
          owner.userId,
        ],
      ),
      "attendance_records_submitted_frozen",
    );
    await expectPg(
      sql(
        "update attendance_sessions set session_label = 'Other' where id = $1",
        [id],
      ),
      "attendance_sessions_submitted_frozen",
    );
    await expectPg(
      sql(
        "update attendance_sessions set status = 'draft', submitted_by_user_id = null, submitted_at = null where id = $1",
        [id],
      ),
      "attendance_sessions_submitted_frozen",
    );
    await expectPg(
      sql("delete from attendance_records where session_id = $1", [id]),
      "attendance_never_deleted",
    );
    await expectPg(
      sql("delete from attendance_sessions where id = $1", [id]),
      "attendance_never_deleted",
    );
    // A correction row that does not match the change is not enough.
    const [record] = await sql<{ id: string }>(
      "select id from attendance_records where session_id = $1 and enrollment_id = $2",
      [id, school.s1],
    );
    const [correction] = await sql<{ id: string }>(
      `insert into attendance_corrections (tenant_id, record_id, session_id, previous_status, new_status, reason, corrected_by_user_id)
       values ($1, $2, $3, 'present', 'late', 'Arrived after the bell', $4) returning id`,
      [ids.alpha, record!.id, id, owner.userId],
    );
    await expectPg(
      sql(
        "update attendance_records set status = 'absent', correction_id = $2 where id = $1",
        [record!.id, correction!.id],
      ),
      "attendance_records_submitted_frozen",
    );
    // The matching one works, exactly once.
    await sql(
      "update attendance_records set status = 'late', correction_id = $2 where id = $1",
      [record!.id, correction!.id],
    );
    await expectPg(
      sql("update attendance_records set status = 'present' where id = $1", [
        record!.id,
      ]),
      "attendance_records_submitted_frozen",
    );
    await expectPg(
      sql(
        "update attendance_corrections set reason = 'changed' where id = $1",
        [correction!.id],
      ),
      "attendance_corrections_frozen",
    );
    await expectPg(
      sql("delete from attendance_corrections where id = $1", [correction!.id]),
      "attendance_never_deleted",
    );
  });

  it("lets a draft change freely, but never its group or date, and takes no corrections", async () => {
    const { id } = await openAttendanceSession(handle.db, teacherA, {
      group: section(),
      date: TODAY,
      label: nextLabel(),
    });
    await saveAttendanceDraft(handle.db, teacherA, id, allPresent("s1"));
    await sql(
      "update attendance_records set status = 'absent' where session_id = $1",
      [id],
    );
    await expectPg(
      sql("update attendance_sessions set section_id = $2 where id = $1", [
        id,
        ids.secB,
      ]),
      "attendance_sessions_identity_frozen",
    );
    const [record] = await sql<{ id: string }>(
      "select id from attendance_records where session_id = $1",
      [id],
    );
    await expectPg(
      sql(
        `insert into attendance_corrections (tenant_id, record_id, session_id, previous_status, new_status, reason, corrected_by_user_id)
         values ($1, $2, $3, 'absent', 'present', 'Not yet submitted', $4)`,
        [ids.alpha, record!.id, id, owner.userId],
      ),
      "attendance_corrections_target_valid",
    );
  });
});

describe("teacher scope (20A.1)", () => {
  it("lists only the groups a teacher may mark today", async () => {
    expect(
      (await listMyAttendanceGroups(handle.db, teacherA))
        .map((g) => g.key)
        .sort(),
    ).toEqual([`batch:${ids.batch}`, `section:${ids.secA}`].sort());
    expect(await listMyAttendanceGroups(handle.db, teacherB)).toEqual([]);
    expect(await listMyAttendanceGroups(handle.db, teacherEnded)).toEqual([]);
    expect(await listMyAttendanceGroups(handle.db, owner)).toEqual([]);
  });

  it("refuses other teachers, an ended assignment, the owner, another institute and a future date", async () => {
    const input = { group: section(), date: TODAY, label: nextLabel() };
    for (const context of [teacherB, teacherEnded, owner, principal]) {
      await expect(
        openAttendanceSession(handle.db, context, input),
      ).rejects.toBeInstanceOf(
        context === principal
          ? AccessDeniedError
          : AttendanceGroupUnavailableError,
      );
    }
    await expect(
      openAttendanceSession(handle.db, ownerBeta, input),
    ).rejects.toBeInstanceOf(AttendanceGroupUnavailableError);
    await expect(
      openAttendanceSession(handle.db, teacherA, {
        ...input,
        group: { sectionId: ids.secB },
      }),
    ).rejects.toBeInstanceOf(AttendanceGroupUnavailableError);
    await expect(
      openAttendanceSession(handle.db, teacherA, {
        ...input,
        date: shiftDay(TODAY, 1),
      }),
    ).rejects.toBeInstanceOf(AttendanceFutureDateError);
    await expect(
      openAttendanceSession(handle.db, teacherA, {
        ...input,
        group: { sectionId: "not-a-uuid" },
      }),
    ).rejects.toBeInstanceOf(ZodError);
    // The ended assignment still covers a day before it ended.
    const earlier = await openAttendanceSession(handle.db, teacherEnded, {
      ...input,
      date: shiftDay(TODAY, -20),
    });
    expect(earlier.created).toBe(true);
  });

  it("opening the same sitting twice gives the same session", async () => {
    const input = { group: section(), date: TODAY, label: "  Morning   roll " };
    const first = await openAttendanceSession(handle.db, teacherA, input);
    const second = await openAttendanceSession(handle.db, teacherA, {
      ...input,
      label: "Morning roll",
    });
    expect(first.created).toBe(true);
    expect(second).toEqual({ id: first.id, created: false });
  });

  it("only teachers of the group and reviewers in its branch can read a session; others get null", async () => {
    const { id } = await openAttendanceSession(handle.db, teacherA, {
      group: section(),
      date: TODAY,
      label: nextLabel(),
    });
    const sheet = await getAttendanceSheet(handle.db, teacherA, id);
    expect(sheet?.canMark).toBe(true);
    expect(sheet?.rows.map((r) => r.enrollmentId).sort()).toEqual(
      [school.s1, school.s2, school.s3].sort(),
    );
    const principalView = await getAttendanceSheet(handle.db, principal, id);
    expect(principalView?.canMark).toBe(false);
    for (const context of [teacherB, coordinatorSouth, ownerBeta, accountant]) {
      expect(await getAttendanceSheet(handle.db, context, id)).toBeNull();
    }
    expect(await getAttendanceSheet(handle.db, teacherA, "nope")).toBeNull();
    await expect(
      saveAttendanceDraft(handle.db, teacherB, id, allPresent("s1")),
    ).rejects.toBeInstanceOf(AttendanceSessionNotFoundError);
    await expect(
      saveAttendanceDraft(handle.db, ownerBeta, id, allPresent("s1")),
    ).rejects.toBeInstanceOf(AttendanceSessionNotFoundError);
  });
});

describe("draft and submit (20A.1)", () => {
  it("saves a partial draft, refuses an incomplete submit, then submits and freezes", async () => {
    const { id } = await openAttendanceSession(handle.db, teacherA, {
      group: section(),
      date: TODAY,
      label: nextLabel(),
    });
    await saveAttendanceDraft(handle.db, teacherA, id, [
      { enrollmentId: school.s1!, status: "absent" },
    ]);
    await saveAttendanceDraft(handle.db, teacherA, id, [
      { enrollmentId: school.s1!, status: "late" },
      { enrollmentId: school.s2!, status: "leave" },
    ]);
    await expect(
      submitAttendanceSession(handle.db, teacherA, id),
    ).rejects.toBeInstanceOf(AttendanceIncompleteError);
    const { counts } = await submitAttendanceSession(handle.db, teacherA, id, [
      { enrollmentId: school.s3!, status: "present" },
    ]);
    expect(counts).toEqual({ present: 1, absent: 0, late: 1, leave: 1 });
    await expect(
      saveAttendanceDraft(handle.db, teacherA, id, allPresent("s1")),
    ).rejects.toBeInstanceOf(AttendanceSessionSubmittedError);
    await expect(
      submitAttendanceSession(handle.db, teacherA, id),
    ).rejects.toBeInstanceOf(AttendanceSessionSubmittedError);
    const sheet = await getAttendanceSheet(handle.db, teacherA, id);
    expect(sheet?.status).toBe("submitted");
    expect(sheet?.canMark).toBe(false);
    const [audit] = await sql<{ actor_user_id: string }>(
      "select actor_user_id from audit_logs where action = 'attendance.submitted' and resource_id = $1",
      [id],
    );
    expect(audit?.actor_user_id).toBe(teacherA.userId);
  });

  it("refuses students who are not in the group: another section, or a coaching enrollment", async () => {
    const { id } = await openAttendanceSession(handle.db, teacherA, {
      group: section(),
      date: TODAY,
      label: nextLabel(),
    });
    for (const key of ["other", "c1"]) {
      await expect(
        saveAttendanceDraft(handle.db, teacherA, id, allPresent(key)),
      ).rejects.toBeInstanceOf(AttendanceNotOnRosterError);
    }
  });

  it("marks a coaching batch from its open assignments", async () => {
    const { id } = await openAttendanceSession(handle.db, teacherA, {
      group: { batchId: ids.batch },
      date: TODAY,
      label: "Day",
    });
    await expect(
      saveAttendanceDraft(handle.db, teacherA, id, allPresent("s1")),
    ).rejects.toBeInstanceOf(AttendanceNotOnRosterError);
    const { counts } = await submitAttendanceSession(
      handle.db,
      teacherA,
      id,
      allPresent("c1", "c2"),
    );
    expect(counts.present).toBe(2);
    const recent = await listMyRecentSessions(handle.db, teacherA);
    expect(recent.some((s) => s.id === id && s.status === "submitted")).toBe(
      true,
    );
    expect(await listMyRecentSessions(handle.db, teacherB)).toEqual([]);
  });

  it("someone without attendance.manage cannot save or submit", async () => {
    const { id } = await openAttendanceSession(handle.db, teacherA, {
      group: section(),
      date: TODAY,
      label: nextLabel(),
    });
    await expect(
      saveAttendanceDraft(handle.db, accountant, id, allPresent("s1")),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      submitAttendanceSession(handle.db, principal, id, allPresent("s1")),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });
});

describe("corrections and the owner view (20B)", () => {
  async function submitted(label = nextLabel()) {
    const { id } = await openAttendanceSession(handle.db, teacherA, {
      group: section(),
      date: TODAY,
      label,
    });
    await submitAttendanceSession(handle.db, teacherA, id, [
      { enrollmentId: school.s1!, status: "absent" },
      { enrollmentId: school.s2!, status: "present" },
      { enrollmentId: school.s3!, status: "present" },
    ]);
    const sheet = await getAttendanceSheet(handle.db, owner, id);
    const recordOf = (key: string) =>
      sheet!.rows.find((r) => r.enrollmentId === school[key])!.recordId!;
    return { id, recordOf };
  }

  it("the owner corrects with a reason; before, after, who and why are kept in order", async () => {
    const { id, recordOf } = await submitted();
    const sheet = await getAttendanceSheet(handle.db, owner, id);
    expect(sheet?.canCorrect).toBe(true);
    await correctAttendanceMark(handle.db, owner, {
      recordId: recordOf("s1"),
      status: "late",
      reason: "Arrived at 9:20, marked absent by mistake",
    });
    await correctAttendanceMark(handle.db, owner, {
      recordId: recordOf("s1"),
      status: "present",
      reason: "Office confirmed the gate register",
    });
    const history = await listSessionCorrections(handle.db, owner, id);
    expect(
      history?.map((h) => [h.previousStatus, h.newStatus, h.reason]),
    ).toEqual([
      ["absent", "late", "Arrived at 9:20, marked absent by mistake"],
      ["late", "present", "Office confirmed the gate register"],
    ]);
    // The teacher of the group reads the same history; others get null.
    expect(
      (await listSessionCorrections(handle.db, teacherA, id))?.length,
    ).toBe(2);
    expect(await listSessionCorrections(handle.db, teacherB, id)).toBeNull();
    const after = await getAttendanceSheet(handle.db, owner, id);
    expect(after?.counts).toEqual({ present: 3, absent: 0, late: 0, leave: 0 });
    const audits = await sql<{ reason: string; actor_user_id: string }>(
      "select reason, actor_user_id from audit_logs where action = 'attendance.corrected' and resource_id = $1 order by created_at",
      [recordOf("s1")],
    );
    expect(audits.map((a) => a.reason)).toEqual([
      "Arrived at 9:20, marked absent by mistake",
      "Office confirmed the gate register",
    ]);
    expect(audits.every((a) => a.actor_user_id === owner.userId)).toBe(true);
  });

  it("refuses a correction without a reason, with no change, or on a draft", async () => {
    const { recordOf } = await submitted();
    for (const reason of ["", "  ", "ok"]) {
      await expect(
        correctAttendanceMark(handle.db, owner, {
          recordId: recordOf("s2"),
          status: "absent",
          reason,
        }),
      ).rejects.toBeInstanceOf(ZodError);
    }
    await expect(
      correctAttendanceMark(handle.db, owner, {
        recordId: recordOf("s2"),
        status: "present",
        reason: "Nothing changes",
      }),
    ).rejects.toBeInstanceOf(AttendanceNoChangeError);
    const { id: draft } = await openAttendanceSession(handle.db, teacherA, {
      group: section(),
      date: TODAY,
      label: nextLabel(),
    });
    await saveAttendanceDraft(handle.db, teacherA, draft, allPresent("s1"));
    const [draftRecord] = await sql<{ id: string }>(
      "select id from attendance_records where session_id = $1",
      [draft],
    );
    await expect(
      correctAttendanceMark(handle.db, owner, {
        recordId: draftRecord!.id,
        status: "absent",
        reason: "Should just re-mark",
      }),
    ).rejects.toBeInstanceOf(AttendanceSessionNotSubmittedError);
    const [{ count }] = (await sql<{ count: string }>(
      "select count(*) from attendance_corrections where record_id = $1",
      [recordOf("s2")],
    )) as [{ count: string }];
    expect(count).toBe("0");
  });

  it("only the owner corrects by default; another institute and malformed ids learn nothing", async () => {
    const { recordOf } = await submitted();
    const input = {
      recordId: recordOf("s3"),
      status: "absent" as const,
      reason: "Left before the first period",
    };
    for (const context of [principal, coordinatorSouth, teacherA, accountant]) {
      await expect(
        correctAttendanceMark(handle.db, context, input),
      ).rejects.toBeInstanceOf(AccessDeniedError);
    }
    await expect(
      correctAttendanceMark(handle.db, ownerBeta, input),
    ).rejects.toBeInstanceOf(AttendanceRecordNotFoundError);
    await expect(
      correctAttendanceMark(handle.db, owner, { ...input, recordId: "nope" }),
    ).rejects.toBeInstanceOf(ZodError);
    expect(
      (await getAttendanceSheet(handle.db, principal, (await submitted()).id))
        ?.canCorrect,
    ).toBe(false);
  });

  it("the owner view lists submitted sessions only, within the person's branches and dates", async () => {
    const { id } = await submitted();
    const { id: draft } = await openAttendanceSession(handle.db, teacherA, {
      group: section(),
      date: TODAY,
      label: nextLabel(),
    });
    const range = { from: shiftDay(TODAY, -1), to: TODAY };
    const ownerList = await listSubmittedSessions(handle.db, owner, range);
    expect(ownerList.some((s) => s.id === id)).toBe(true);
    expect(ownerList.some((s) => s.id === draft)).toBe(false);
    expect(ownerList.every((s) => s.status === "submitted")).toBe(true);
    const row = ownerList.find((s) => s.id === id)!;
    expect(row.counts).toEqual({ present: 2, absent: 1, late: 0, leave: 0 });
    expect(row.branchName).toBe("North");
    expect(
      (await listSubmittedSessions(handle.db, principal, range)).some(
        (s) => s.id === id,
      ),
    ).toBe(true);
    expect(
      await listSubmittedSessions(handle.db, coordinatorSouth, range),
    ).toEqual([]);
    expect(
      await listSubmittedSessions(handle.db, owner, {
        ...range,
        branchId: ids.south,
      }),
    ).toEqual([]);
    expect(
      await listSubmittedSessions(handle.db, owner, {
        from: shiftDay(TODAY, -30),
        to: shiftDay(TODAY, -20),
      }),
    ).not.toContainEqual(expect.objectContaining({ id }));
    expect(
      await listSubmittedSessions(handle.db, owner, {
        from: "2026-13-45",
        to: TODAY,
      }),
    ).toEqual([]);
    expect(await listSubmittedSessions(handle.db, ownerBeta, range)).toEqual(
      [],
    );
    for (const context of [teacherA, accountant]) {
      await expect(
        listSubmittedSessions(handle.db, context, range),
      ).rejects.toBeInstanceOf(AccessDeniedError);
    }
  });
});
