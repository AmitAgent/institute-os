import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { createDb, type DbHandle } from "@/lib/db";
import {
  assignEnrollmentToBatch,
  createBatch,
  createCourse,
  endBatchAssignment,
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
  correctAttendanceMark,
  getAttendanceSheet,
  openAttendanceSession,
  saveAttendanceDraft,
  shiftDay,
  submitAttendanceSession,
} from "@/modules/attendance";
import {
  getMyChildAttendance,
  getMyNotificationPreferences,
  listMyNotices,
  NotAGuardianError,
  saveMyNotificationPreferences,
} from "@/modules/parent-portal";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  getGuardianNotificationPreferences,
} from "@/modules/communications";
import { createGuardianPortalAccess } from "@/modules/students/portal-access";
import {
  NoticeAudienceUnavailableError,
  NoticeExpiryError,
  NoticeNeedsAudienceError,
  NoticeNotDraftError,
  NoticeNotFoundError,
  NoticeNotPublishedError,
  createNoticeDraft,
  expireNotice,
  getNotice,
  listNotices,
  listNoticesForGuardian,
  publishNotice,
  updateNoticeDraft,
  type AudienceInput,
} from "@/modules/communications";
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
import {
  setEnrollmentGuardianVisibility,
  setEnrollmentStatus,
} from "@/modules/students/enrollments";
import { createGuardian } from "@/modules/students/guardians";
import { linkGuardian, revokeLink, verifyLink } from "@/modules/students/links";
import { templateClause } from "./template-db";

/**
 * Phase 21 acceptance tests on a real, throwaway PostgreSQL database: notices and the server-side audience
 * resolution (21A.1), parent attendance history (21A.2), portal notices and notification preferences (21B).
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_p21_${process.pid}_${Date.now()}`;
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
let principal: AccessContext; // notices.manage, all branches
let coordinatorNorth: AccessContext; // notices.manage, limited to north
let teacherA: AccessContext; // marks north 5A and the evening batch
let accountant: AccessContext; // no notice permission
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
    applicantName: `Phase21 Child ${String(++child).padStart(2, "0")}`,
    dateOfBirth: "2014-06-30",
    guardianName: `Phase21 Guardian ${child}`,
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

let guardians = 0;
type Area = "attendance" | "fees" | "notices";
/** A guardian with a link to the student; verified unless told otherwise. */
async function guardianOf(
  studentId: string,
  options: { areas?: Area[]; verified?: boolean; context?: AccessContext } = {},
) {
  const context = options.context ?? owner;
  const { id: guardianId } = await createGuardian(handle.db, context, {
    fullName: `Phase21 Parent ${++guardians}`,
    phone: "90000 54321",
  });
  const { id: linkId } = await linkGuardian(handle.db, context, {
    studentId,
    guardianId,
    details: {
      relationshipType: "father",
      isPrimaryContact: false,
      mayReceiveMessages: false,
      permittedAccess: options.areas ?? ["attendance", "notices"],
    },
  });
  if (options.verified !== false) {
    await verifyLink(handle.db, context, linkId, "in_person");
  }
  return { guardianId, linkId };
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

  const branch = async (code: string, name: string, ctx = owner) =>
    (await createBranch(handle.db, ctx, { code, name })).id;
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
  ids.class5North = (
    await createSchoolClass(handle.db, owner, {
      branchProgramId: ids.pNorthSchool,
      name: "Class 5",
    })
  ).id;
  ids.class6North = (
    await createSchoolClass(handle.db, owner, {
      branchProgramId: ids.pNorthSchool,
      name: "Class 6",
    })
  ).id;
  ids.class5South = (
    await createSchoolClass(handle.db, owner, {
      branchProgramId: ids.pSouthSchool,
      name: "Class 5",
    })
  ).id;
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
  ids.sec6A = await section(ids.class6North, "A");
  ids.secSouth = await section(ids.class5South, "A");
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
  const batch = async (name: string) =>
    (
      await createBatch(handle.db, owner, {
        courseId: ids.course,
        name,
        slots: [{ weekday: 1, startsAt: "16:00", endsAt: "17:30" }],
      })
    ).id;
  ids.evening = await batch("Evening");
  ids.morning = await batch("Morning");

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
  teacherA = await contextOf(
    await member(ids.alpha, "teacher-a@example.in", "teacher"),
    ids.alpha,
  );
  accountant = await contextOf(
    await member(ids.alpha, "accounts@example.in", "accountant"),
    ids.alpha,
  );
  const { id: staffA } = await createStaff(handle.db, owner, {
    fullName: "Teacher A",
    homeBranchId: ids.north,
    employmentStatus: "active",
  });
  await linkStaffAccount(handle.db, owner, staffA, teacherA.membershipId);
  for (const pair of [ids.pNorthSchool, ids.pNorthCoaching]) {
    await assignStaffToBranchProgram(handle.db, owner, {
      staffId: staffA,
      branchProgramId: pair!,
      startsOn: shiftDay(TODAY, -90),
    });
  }
  await assignTeacher(handle.db, owner, {
    staffId: staffA,
    kind: "class_teacher",
    sectionId: ids.sec5A,
    startsOn: shiftDay(TODAY, -60),
  });
  await assignTeacher(handle.db, owner, {
    staffId: staffA,
    kind: "subject_teacher",
    batchId: ids.evening,
    subjectId: ids.physics,
    startsOn: shiftDay(TODAY, -60),
  });
}, 180_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

let noticeCount = 0;
async function published(
  audiences: AudienceInput[],
  context: AccessContext = owner,
) {
  const { id } = await createNoticeDraft(handle.db, context, {
    title: `Notice ${++noticeCount}`,
    body: "School closes early on Friday.",
    audiences,
  });
  await publishNotice(handle.db, context, id);
  return id;
}
const visibleTo = async (guardianId: string, tenantId = ids.alpha) =>
  (await listNoticesForGuardian(handle.db, tenantId, guardianId)).map(
    (n) => n.id,
  );

describe("notice audience resolution (21A.1)", () => {
  it("matches each audience kind only to guardians whose child fits it", async () => {
    // Child 1: north school, class 5 section A. Child 2: north coaching, evening batch. Child 3: south school.
    const c1 = await enrol(ids.pNorthSchool);
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId: c1.enrollmentId,
      sectionId: ids.sec5A,
    });
    const c2 = await enrol(ids.pNorthCoaching);
    await assignEnrollmentToBatch(handle.db, owner, {
      enrollmentId: c2.enrollmentId,
      batchId: ids.evening,
    });
    const c3 = await enrol(ids.pSouthSchool);
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId: c3.enrollmentId,
      sectionId: ids.secSouth,
    });
    const g1 = (await guardianOf(c1.studentId)).guardianId;
    const g2 = (await guardianOf(c2.studentId)).guardianId;
    const g3 = (await guardianOf(c3.studentId)).guardianId;

    const everyone = await published([{ scope: "institute" }]);
    const north = await published([{ scope: "branch", targetId: ids.north }]);
    const school = await published([
      { scope: "program", targetId: ids.school },
    ]);
    const class5 = await published([
      { scope: "class", targetId: ids.class5North },
    ]);
    const class6 = await published([
      { scope: "class", targetId: ids.class6North },
    ]);
    const sec5A = await published([{ scope: "section", targetId: ids.sec5A }]);
    const sec5B = await published([{ scope: "section", targetId: ids.sec5B }]);
    const evening = await published([
      { scope: "batch", targetId: ids.evening },
    ]);
    const morning = await published([
      { scope: "batch", targetId: ids.morning },
    ]);
    const onlyG3 = await published([{ scope: "guardian", targetId: g3 }]);
    const mixed = await published([
      { scope: "section", targetId: ids.sec5B },
      { scope: "batch", targetId: ids.evening },
    ]);

    const all = [everyone, north, school, class5, class6, sec5A, sec5B];
    const seen = async (g: string) =>
      (await visibleTo(g)).filter((id) =>
        [...all, evening, morning, onlyG3, mixed].includes(id),
      );
    expect((await seen(g1)).sort()).toEqual(
      [everyone, north, school, class5, sec5A].sort(),
    );
    expect((await seen(g2)).sort()).toEqual(
      [everyone, north, evening, mixed].sort(),
    );
    expect((await seen(g3)).sort()).toEqual([everyone, school, onlyG3].sort());
  });

  it("drafts, scheduled, ended and expired notices are never visible", async () => {
    const c = await enrol(ids.pNorthSchool);
    const { guardianId } = await guardianOf(c.studentId);
    const draft = await createNoticeDraft(handle.db, owner, {
      title: "Draft",
      body: "Not yet",
      audiences: [{ scope: "institute" }],
    });
    const scheduled = await createNoticeDraft(handle.db, owner, {
      title: "Next week",
      body: "Later",
      audiences: [{ scope: "institute" }],
    });
    await publishNotice(handle.db, owner, scheduled.id, {
      publishAt: `${shiftDay(TODAY, 7)}T09:00`,
    });
    const expired = await published([{ scope: "institute" }]);
    await expireNotice(handle.db, owner, expired);
    const live = await published([{ scope: "institute" }]);
    // An end that has passed hides it even while the status still says published (raw SQL: the past is not allowed
    // through the form).
    const ended = await published([{ scope: "institute" }]);
    await handle.pool.query(
      "alter table notices disable trigger notices_guard",
    );
    await sql(
      "update notices set visible_from = now() - interval '2 days', expires_at = now() - interval '1 day' where id = $1",
      [ended],
    );
    await handle.pool.query("alter table notices enable trigger notices_guard");
    const seen = await visibleTo(guardianId);
    expect(seen).toContain(live);
    for (const hidden of [draft.id, scheduled.id, expired, ended]) {
      expect(seen).not.toContain(hidden);
    }
    const staff = await listNotices(handle.db, owner);
    expect(staff.find((n) => n.id === scheduled.id)?.scheduled).toBe(true);
    expect(staff.find((n) => n.id === ended)?.ended).toBe(true);
  });

  it("no notices through an unverified or revoked link, a link without notices, a hidden, withdrawn or moved enrollment", async () => {
    const make = async () => {
      const c = await enrol(ids.pNorthSchool);
      await placeEnrollmentInSection(handle.db, owner, {
        enrollmentId: c.enrollmentId,
        sectionId: ids.sec6A,
      });
      return c;
    };
    const target = await published([{ scope: "section", targetId: ids.sec6A }]);
    const everyone = await published([{ scope: "institute" }]);

    const unverified = await guardianOf((await make()).studentId, {
      verified: false,
    });
    const revokedStudent = (await make()).studentId;
    const revoked = await guardianOf(revokedStudent);
    await guardianOf(revokedStudent); // a second verified guardian, so revoking the first is allowed
    await revokeLink(handle.db, owner, revoked.linkId, "Custody changed");
    const noNotices = await guardianOf((await make()).studentId, {
      areas: ["attendance", "fees"],
    });
    for (const g of [unverified, revoked, noNotices]) {
      expect(await visibleTo(g.guardianId)).toEqual([]);
    }
    // Named directly, still nothing without a notices-permitting link.
    const named = await published([
      { scope: "guardian", targetId: noNotices.guardianId },
    ]);
    expect(await visibleTo(noNotices.guardianId)).not.toContain(named);

    const hiddenChild = await make();
    const hidden = await guardianOf(hiddenChild.studentId);
    await setEnrollmentGuardianVisibility(
      handle.db,
      owner,
      hiddenChild.enrollmentId,
      false,
    );
    expect(await visibleTo(hidden.guardianId)).not.toContain(target);
    expect(await visibleTo(hidden.guardianId)).toContain(everyone);

    const withdrawnChild = await make();
    const withdrawn = await guardianOf(withdrawnChild.studentId);
    await setEnrollmentStatus(
      handle.db,
      owner,
      withdrawnChild.enrollmentId,
      "withdrawn",
      "Family moved away",
    );
    expect(await visibleTo(withdrawn.guardianId)).not.toContain(target);

    const movedChild = await enrol(ids.pNorthCoaching);
    await assignEnrollmentToBatch(handle.db, owner, {
      enrollmentId: movedChild.enrollmentId,
      batchId: ids.morning,
    });
    const moved = await guardianOf(movedChild.studentId);
    const morningNotice = await published([
      { scope: "batch", targetId: ids.morning },
    ]);
    expect(await visibleTo(moved.guardianId)).toContain(morningNotice);
    await endBatchAssignment(handle.db, owner, {
      enrollmentId: movedChild.enrollmentId,
      batchId: ids.morning,
      reason: "Left the batch",
    });
    expect(await visibleTo(moved.guardianId)).not.toContain(morningNotice);
  });

  it("another institute's guardians never see this institute's notices, and the reverse", async () => {
    const id = await published([{ scope: "institute" }]);
    const betaBranch = (
      await createBranch(handle.db, ownerBeta, { code: "main", name: "Main" })
    ).id;
    const betaProgram = (
      await createProgram(handle.db, ownerBeta, {
        code: "school",
        name: "School",
        academicModel: "school",
      })
    ).id;
    const betaPair = (
      await offerProgramAtBranch(handle.db, ownerBeta, {
        branchId: betaBranch,
        programId: betaProgram,
      })
    ).id;
    const betaChild = await enrol(betaPair, ownerBeta);
    const betaGuardian = await guardianOf(betaChild.studentId, {
      context: ownerBeta,
    });
    expect(await visibleTo(betaGuardian.guardianId, ids.beta)).toEqual([]);
    // Alpha's guardian id asked about in beta, and the reverse: nothing.
    expect(await visibleTo(betaGuardian.guardianId, ids.alpha)).toEqual([]);
    const { id: betaNotice } = await createNoticeDraft(handle.db, ownerBeta, {
      title: "Beta",
      body: "Beta only",
      audiences: [{ scope: "institute" }],
    });
    await publishNotice(handle.db, ownerBeta, betaNotice);
    expect(await visibleTo(betaGuardian.guardianId, ids.beta)).toEqual([
      betaNotice,
    ]);
    expect(await getNotice(handle.db, ownerBeta, id)).toBeNull();
    await expect(expireNotice(handle.db, ownerBeta, id)).rejects.toBeInstanceOf(
      NoticeNotFoundError,
    );
    // An audience from another institute is refused.
    await expect(
      createNoticeDraft(handle.db, owner, {
        title: "x",
        body: "y",
        audiences: [{ scope: "branch", targetId: betaBranch }],
      }),
    ).rejects.toBeInstanceOf(NoticeAudienceUnavailableError);
  });
});

describe("notice lifecycle and permissions (21A.1)", () => {
  it("edits a draft, refuses publishing without an audience or with an end before the start, then freezes it", async () => {
    const { id } = await createNoticeDraft(handle.db, principal, {
      title: "Sports day",
      body: "Draft text",
      audiences: [],
    });
    await expect(
      publishNotice(handle.db, principal, id),
    ).rejects.toBeInstanceOf(NoticeNeedsAudienceError);
    await updateNoticeDraft(handle.db, principal, id, {
      title: "Sports day",
      body: "Final text",
      expiresAt: `${shiftDay(TODAY, 3)}T18:00`,
      audiences: [
        { scope: "branch", targetId: ids.north },
        { scope: "branch", targetId: ids.north },
      ],
    });
    await expect(
      publishNotice(handle.db, principal, id, {
        publishAt: `${shiftDay(TODAY, 5)}T09:00`,
      }),
    ).rejects.toBeInstanceOf(NoticeExpiryError);
    await publishNotice(handle.db, principal, id);
    const view = await getNotice(handle.db, principal, id);
    expect(view?.status).toBe("published");
    expect(view?.body).toBe("Final text");
    expect(view?.audiences).toEqual([
      { scope: "branch", targetId: ids.north, label: "North" },
    ]);
    await expect(
      updateNoticeDraft(handle.db, principal, id, {
        title: "Changed",
        body: "Changed",
        audiences: [{ scope: "institute" }],
      }),
    ).rejects.toBeInstanceOf(NoticeNotDraftError);
    await expect(
      publishNotice(handle.db, principal, id),
    ).rejects.toBeInstanceOf(NoticeNotDraftError);
    await expireNotice(handle.db, principal, id);
    await expect(expireNotice(handle.db, principal, id)).rejects.toBeInstanceOf(
      NoticeNotPublishedError,
    );
    const actions = await sql<{ action: string }>(
      "select action from audit_logs where resource_id = $1 order by created_at",
      [id],
    );
    expect(actions.map((a) => a.action)).toEqual([
      "notice.created",
      "notice.published",
      "notice.expired",
    ]);
  });

  it("the database refuses publishing without an audience, changing a published notice or its audiences, and deleting", async () => {
    const { id: empty } = await createNoticeDraft(handle.db, owner, {
      title: "Empty",
      body: "No audience",
      audiences: [],
    });
    await expect(
      sql(
        "update notices set status = 'published', visible_from = now(), published_at = now(), published_by_user_id = $2 where id = $1",
        [empty, owner.userId],
      ),
    ).rejects.toMatchObject({ constraint: "notices_publish_needs_audience" });
    const id = await published([{ scope: "institute" }]);
    await expect(
      sql("update notices set body = 'edited' where id = $1", [id]),
    ).rejects.toMatchObject({ constraint: "notices_published_frozen" });
    await expect(
      sql("delete from notice_audiences where notice_id = $1", [id]),
    ).rejects.toMatchObject({ constraint: "notice_audiences_frozen" });
    await expect(
      sql(
        "insert into notice_audiences (tenant_id, notice_id, scope, branch_id) values ($1, $2, 'branch', $3)",
        [ids.alpha, id, ids.south],
      ),
    ).rejects.toMatchObject({ constraint: "notice_audiences_frozen" });
    await expect(
      sql("delete from notices where id = $1", [id]),
    ).rejects.toMatchObject({ constraint: "notices_never_deleted" });
    await expect(
      sql(
        "insert into notice_audiences (tenant_id, notice_id, scope) values ($1, $2, 'branch')",
        [ids.alpha, empty],
      ),
    ).rejects.toMatchObject({ constraint: "notice_audiences_shape" });
  });

  it("branch-limited staff target only their branches and see only notices inside them", async () => {
    const own = await published(
      [
        { scope: "branch", targetId: ids.north },
        { scope: "section", targetId: ids.sec5A },
        { scope: "batch", targetId: ids.evening },
      ],
      coordinatorNorth,
    );
    for (const audience of [
      { scope: "institute" },
      { scope: "branch", targetId: ids.south },
      { scope: "section", targetId: ids.secSouth },
      { scope: "program", targetId: ids.school },
    ] as AudienceInput[]) {
      await expect(
        createNoticeDraft(handle.db, coordinatorNorth, {
          title: "x",
          body: "y",
          audiences: [audience],
        }),
      ).rejects.toBeInstanceOf(NoticeAudienceUnavailableError);
    }
    const wide = await published([{ scope: "institute" }]);
    const south = await published([{ scope: "branch", targetId: ids.south }]);
    const listed = (await listNotices(handle.db, coordinatorNorth)).map(
      (n) => n.id,
    );
    expect(listed).toContain(own);
    expect(listed).not.toContain(wide);
    expect(listed).not.toContain(south);
    await expect(
      expireNotice(handle.db, coordinatorNorth, wide),
    ).rejects.toBeInstanceOf(NoticeNotFoundError);
    expect(await getNotice(handle.db, coordinatorNorth, south)).toBeNull();
    // The owner sees everything.
    const all = (await listNotices(handle.db, owner)).map((n) => n.id);
    expect(all).toEqual(expect.arrayContaining([own, wide, south]));
  });

  it("refuses people without notice permissions and malformed input", async () => {
    const input = {
      title: "x",
      body: "y",
      audiences: [{ scope: "institute" }] as AudienceInput[],
    };
    for (const context of [teacherA, accountant]) {
      await expect(
        createNoticeDraft(handle.db, context, input),
      ).rejects.toBeInstanceOf(AccessDeniedError);
      await expect(listNotices(handle.db, context)).rejects.toBeInstanceOf(
        AccessDeniedError,
      );
    }
    await expect(
      createNoticeDraft(handle.db, owner, { ...input, title: "  " }),
    ).rejects.toBeInstanceOf(ZodError);
    await expect(
      createNoticeDraft(handle.db, owner, {
        ...input,
        audiences: [{ scope: "branch" }],
      }),
    ).rejects.toBeInstanceOf(ZodError);
    await expect(
      createNoticeDraft(handle.db, owner, {
        ...input,
        audiences: [{ scope: "institute", targetId: ids.north }],
      }),
    ).rejects.toBeInstanceOf(ZodError);
    expect(await getNotice(handle.db, owner, "not-an-id")).toBeNull();
  });
});

let portalCount = 0;
/** Gives the guardian a portal login and returns the signed-in parent's access context. */
async function signInAs(guardianId: string) {
  const email = `p21.parent.${++portalCount}@example.in`;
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

describe("parent attendance history (21A.2)", () => {
  it("a guardian sees only their linked child's submitted attendance; any other id is null", async () => {
    const mine = await enrol(ids.pNorthSchool);
    const theirs = await enrol(ids.pNorthSchool);
    for (const c of [mine, theirs]) {
      await placeEnrollmentInSection(handle.db, owner, {
        enrollmentId: c.enrollmentId,
        sectionId: ids.sec5A,
      });
    }
    const A = await guardianOf(mine.studentId);
    const B = await guardianOf(theirs.studentId);
    const parentA = await signInAs(A.guardianId);
    const parentB = await signInAs(B.guardianId);

    // One submitted day (everyone in 5A marked), one draft day, one submitted day later corrected.
    const markAll = async (label: string, date: string, submit: boolean) => {
      const { id } = await openAttendanceSession(handle.db, teacherA, {
        group: { sectionId: ids.sec5A },
        date,
        label,
      });
      const sheet = await getAttendanceSheet(handle.db, teacherA, id);
      const marks = sheet!.rows.map((r) => ({
        enrollmentId: r.enrollmentId,
        status:
          r.enrollmentId === mine.enrollmentId
            ? ("absent" as const)
            : ("present" as const),
      }));
      if (submit) await submitAttendanceSession(handle.db, teacherA, id, marks);
      else await saveAttendanceDraft(handle.db, teacherA, id, marks);
      return id;
    };
    await markAll("Day", shiftDay(TODAY, -2), true);
    await markAll("Day", shiftDay(TODAY, -1), false);
    const corrected = await markAll("Day", TODAY, true);
    const record = (await getAttendanceSheet(
      handle.db,
      owner,
      corrected,
    ))!.rows.find((r) => r.enrollmentId === mine.enrollmentId)!.recordId!;
    await correctAttendanceMark(handle.db, owner, {
      recordId: record,
      status: "late",
      reason: "Came at 9:15",
    });

    const seen = await getMyChildAttendance(handle.db, parentA, mine.studentId);
    expect(seen?.enrollments).toHaveLength(1);
    const days = seen!.enrollments[0]!.days;
    expect(days.map((d) => [d.date, d.status])).toEqual([
      [TODAY, "late"],
      [shiftDay(TODAY, -2), "absent"],
    ]);
    expect(seen!.enrollments[0]!.counts).toEqual({
      present: 0,
      absent: 1,
      late: 1,
      leave: 0,
    });
    // Guardian A asking for B's child, B asking for A's, malformed and unknown: all null.
    expect(
      await getMyChildAttendance(handle.db, parentA, theirs.studentId),
    ).toBeNull();
    expect(
      await getMyChildAttendance(handle.db, parentB, mine.studentId),
    ).toBeNull();
    expect(await getMyChildAttendance(handle.db, parentA, "nope")).toBeNull();
    expect(
      await getMyChildAttendance(
        handle.db,
        parentA,
        "00000000-0000-4000-8000-000000000000",
      ),
    ).toBeNull();
    // B's own view shows B's child as present on the submitted days.
    const bView = await getMyChildAttendance(
      handle.db,
      parentB,
      theirs.studentId,
    );
    expect(
      bView!.enrollments[0]!.days.every((d) => d.status === "present"),
    ).toBe(true);
  });

  it("a link without attendance, a revoked link or a hidden enrollment shows nothing", async () => {
    const c = await enrol(ids.pNorthSchool);
    const noAttendance = await guardianOf(c.studentId, {
      areas: ["fees", "notices"],
    });
    const parent = await signInAs(noAttendance.guardianId);
    expect(
      await getMyChildAttendance(handle.db, parent, c.studentId),
    ).toBeNull();

    const d = await enrol(ids.pNorthSchool);
    const revoked = await guardianOf(d.studentId);
    await guardianOf(d.studentId); // a second verified guardian, so revoking the first is allowed
    const revokedParent = await signInAs(revoked.guardianId);
    expect(
      await getMyChildAttendance(handle.db, revokedParent, d.studentId),
    ).not.toBeNull();
    await revokeLink(handle.db, owner, revoked.linkId, "Custody changed");
    expect(
      await getMyChildAttendance(handle.db, revokedParent, d.studentId),
    ).toBeNull();

    const e = await enrol(ids.pNorthSchool);
    const hidden = await guardianOf(e.studentId);
    const hiddenParent = await signInAs(hidden.guardianId);
    await setEnrollmentGuardianVisibility(
      handle.db,
      owner,
      e.enrollmentId,
      false,
    );
    expect(
      (await getMyChildAttendance(handle.db, hiddenParent, e.studentId))
        ?.enrollments,
    ).toEqual([]);
  });

  it("staff accounts get nothing from the parent layer", async () => {
    const c = await enrol(ids.pNorthSchool);
    await expect(
      getMyChildAttendance(handle.db, teacherA, c.studentId),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });
});

describe("notices in the portal and notification preferences (21B)", () => {
  it("the portal lists notices resolved for the signed-in guardian only", async () => {
    const mine = await enrol(ids.pNorthSchool);
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId: mine.enrollmentId,
      sectionId: ids.sec5B,
    });
    const other = await enrol(ids.pSouthSchool);
    const A = await guardianOf(mine.studentId);
    const B = await guardianOf(other.studentId);
    const parentA = await signInAs(A.guardianId);
    const parentB = await signInAs(B.guardianId);
    const forA = await published([{ scope: "section", targetId: ids.sec5B }]);
    const forB = await published([
      { scope: "guardian", targetId: B.guardianId },
    ]);
    const a = (await listMyNotices(handle.db, parentA)).map((n) => n.id);
    const b = (await listMyNotices(handle.db, parentB)).map((n) => n.id);
    expect(a).toContain(forA);
    expect(a).not.toContain(forB);
    expect(b).toContain(forB);
    expect(b).not.toContain(forA);
    await expect(listMyNotices(handle.db, teacherA)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
  });

  it("preferences start at the recorded defaults, save, and are the guardian's own", async () => {
    const c = await enrol(ids.pNorthSchool);
    const A = await guardianOf(c.studentId);
    const B = await guardianOf(c.studentId);
    const parentA = await signInAs(A.guardianId);
    const parentB = await signInAs(B.guardianId);
    expect(DEFAULT_NOTIFICATION_PREFERENCES).toEqual({
      whatsappOptIn: false,
      smsOptIn: false,
      emailOptIn: false,
      noticesEnabled: true,
      attendanceEnabled: true,
      feesEnabled: true,
      quietHoursStart: "21:00",
      quietHoursEnd: "07:00",
    });
    expect(await getMyNotificationPreferences(handle.db, parentA)).toEqual({
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      saved: false,
    });
    const chosen = {
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      whatsappOptIn: true,
      feesEnabled: false,
      quietHoursStart: "22:30",
    };
    await saveMyNotificationPreferences(handle.db, parentA, chosen);
    expect(await getMyNotificationPreferences(handle.db, parentA)).toEqual({
      ...chosen,
      saved: true,
    });
    // B, on the same child, is untouched; Phase 25 reads the same values by guardian id.
    expect(
      (await getMyNotificationPreferences(handle.db, parentB))?.saved,
    ).toBe(false);
    expect(
      await getGuardianNotificationPreferences(
        handle.db,
        ids.alpha,
        A.guardianId,
      ),
    ).toEqual({ ...chosen, saved: true });
    expect(
      (
        await getGuardianNotificationPreferences(
          handle.db,
          ids.beta,
          A.guardianId,
        )
      ).saved,
    ).toBe(false);
    await saveMyNotificationPreferences(handle.db, parentA, {
      ...chosen,
      emailOptIn: true,
    });
    const [audit] = await sql<{
      previous_values: Record<string, unknown>;
      new_values: Record<string, unknown>;
      actor_user_id: string;
    }>(
      "select previous_values, new_values, actor_user_id from audit_logs where action = 'guardian.notification_preferences_saved' and resource_id = $1 order by created_at desc limit 1",
      [A.guardianId],
    );
    expect(audit?.previous_values).toEqual({ emailOptIn: false });
    expect(audit?.new_values).toEqual({ emailOptIn: true });
    expect(audit?.actor_user_id).toBe(parentA.userId);
  });

  it("refuses bad quiet hours and staff accounts", async () => {
    const c = await enrol(ids.pNorthSchool);
    const parent = await signInAs((await guardianOf(c.studentId)).guardianId);
    for (const bad of [
      { quietHoursStart: "25:00" },
      { quietHoursStart: "9pm" },
      { quietHoursStart: "07:00", quietHoursEnd: "07:00" },
    ]) {
      await expect(
        saveMyNotificationPreferences(handle.db, parent, {
          ...DEFAULT_NOTIFICATION_PREFERENCES,
          ...bad,
        }),
      ).rejects.toBeInstanceOf(ZodError);
    }
    // A teacher has no parent-portal access; the owner has every key but is not a guardian.
    await expect(
      saveMyNotificationPreferences(
        handle.db,
        teacherA,
        DEFAULT_NOTIFICATION_PREFERENCES,
      ),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      saveMyNotificationPreferences(
        handle.db,
        owner,
        DEFAULT_NOTIFICATION_PREFERENCES,
      ),
    ).rejects.toBeInstanceOf(NotAGuardianError);
    expect(await getMyNotificationPreferences(handle.db, owner)).toBeNull();
    await expect(
      sql(
        "insert into guardian_notification_preferences (tenant_id, guardian_id, quiet_hours_start, quiet_hours_end, updated_by_user_id) values ($1, $2, '08:00', '08:00', $3)",
        [ids.alpha, (await guardianOf(c.studentId)).guardianId, owner.userId],
      ),
    ).rejects.toMatchObject({
      constraint: "guardian_notification_preferences_quiet_hours_valid",
    });
  });
});
