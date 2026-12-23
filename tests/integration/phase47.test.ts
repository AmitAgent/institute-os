import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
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
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  bootstrapOwnerUnchecked,
  grantMembershipUnchecked,
} from "@/modules/identity-access/membership-store";
import {
  AccessDeniedError,
  can,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { ensureRoleTemplates } from "@/modules/identity-access/role-sync";
import {
  createBranch,
  createProgram,
  offerProgramAtBranch,
} from "@/modules/organisation";
import { getMyChildTimetable } from "@/modules/parent-portal";
import { institutionToday } from "@/modules/staff";
import {
  myLearning,
  myLearningFile,
  myResults,
  myTimetable,
  whoAmI,
} from "@/modules/student-portal";
import { createGuardian } from "@/modules/students/guardians";
import { linkGuardian, verifyLink } from "@/modules/students/links";
import { createGuardianPortalAccess } from "@/modules/students/portal-access";
import {
  createStudentPortalAccess,
  getStudentPortalAccess,
  revokeStudentPortalAccess,
  StudentAlreadyHasPortalError,
} from "@/modules/students/student-portal-access";
import { PortalAccountUnavailableError } from "@/modules/students/portal-access";
import { MockStorage } from "@/integrations/storage/mock";
import { templateClause } from "./template-db";

/**
 * Phase 47 acceptance tests (ADR-0055) on a real, throwaway PostgreSQL database: a student invited by the institute
 * sees only their own timetable, homework and published results; never fees; never another student's; a parent can
 * show a young child's timetable; one sign-in is never both a guardian's and a student's; tenant isolation and wrong
 * roles.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");
const testDbName = `institute_os_p47_${process.pid}_${Date.now()}`;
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
let teacher: AccessContext;
let TODAY: string;
const sent: string[] = [];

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
async function contextOf(userId: string, tenantId: string) {
  const result = await resolveAccess(handle.db, { userId, tenantId });
  if (!result.ok) throw new Error(`expected access, got ${result.reason}`);
  return result.context;
}
async function member(tenantId: string, email: string, roleKey: string) {
  const userId = await makeUser(email);
  await grantMembershipUnchecked(handle.db, { tenantId, userId }, script);
  await assignRoleUnchecked(handle.db, { tenantId, userId, roleKey }, script);
  return contextOf(userId, tenantId);
}
const accounts = {
  findOrCreateUser: async ({ email }: { email: string }) => {
    const [found] = await sql<{ id: string }>(
      "select id from users where email = $1",
      [email],
    );
    return found
      ? { id: found.id, created: false }
      : { id: await makeUser(email), created: true };
  },
  sendSetupLink: async (email: string) => {
    sent.push(email);
  },
};
async function signedIn(email: string) {
  const [user] = await sql<{ id: string }>(
    "select id from users where email = $1",
    [email],
  );
  return contextOf(user!.id, ids.alpha!);
}
let child = 0;
async function enrol(name: string) {
  const { id } = await createApplication(handle.db, owner, {
    applicantName: name,
    dateOfBirth: "2014-06-30",
    guardianName: `Applicant Guardian ${++child}`,
    guardianPhone: "90000 12345",
  });
  await confirmNewStudent(handle.db, owner, id);
  await selectBranchProgram(handle.db, owner, id, ids.pSchool!);
  await submitApplication(handle.db, owner, id);
  await approveApplication(handle.db, owner, id);
  const { enrollmentId } = await activateApplication(handle.db, owner, id);
  const [row] = await sql<{ student_id: string }>(
    "select student_id from student_enrollments where id = $1",
    [enrollmentId],
  );
  return { enrollmentId, studentId: row!.student_id };
}
const isoWeekday = (day: string) => {
  const w = new Date(`${day}T00:00:00Z`).getUTCDay();
  return w === 0 ? 7 : w;
};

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
  teacher = await member(ids.alpha, "teacher@example.in", "teacher");
  TODAY = await institutionToday(handle.db, ids.alpha);

  ids.north = (
    await createBranch(handle.db, owner, { code: "north", name: "North" })
  ).id;
  const school = (
    await createProgram(handle.db, owner, {
      code: "school",
      name: "School",
      academicModel: "school",
    })
  ).id;
  ids.pSchool = (
    await offerProgramAtBranch(handle.db, owner, {
      branchId: ids.north,
      programId: school,
    })
  ).id;
  ids.year = (
    await createAcademicYear(handle.db, owner, {
      name: "Current year",
      startsOn: shiftDay(TODAY, -100),
      endsOn: shiftDay(TODAY, 200),
    })
  ).id;
  ids.class5 = (
    await createSchoolClass(handle.db, owner, {
      branchProgramId: ids.pSchool,
      name: "Class 5",
    })
  ).id;
  for (const name of ["A", "B"])
    ids[`sec${name}`] = (
      await createSchoolSection(handle.db, owner, {
        classId: ids.class5,
        academicYearId: ids.year,
        name,
      })
    ).id;
  ids.maths = (
    await createSubject(handle.db, owner, {
      branchProgramId: ids.pSchool,
      name: "Mathematics",
    })
  ).id;
  const a = await enrol("Student Asha");
  const b = await enrol("Student Bilal");
  ids.studentA = a.studentId;
  ids.studentB = b.studentId;
  await placeEnrollmentInSection(handle.db, owner, {
    enrollmentId: a.enrollmentId,
    sectionId: ids.secA,
  });
  await placeEnrollmentInSection(handle.db, owner, {
    enrollmentId: b.enrollmentId,
    sectionId: ids.secB,
  });
  for (const [section, start, end] of [
    [ids.secA, "09:00", "09:40"],
    [ids.secB, "10:00", "10:40"],
  ])
    await sql(
      "insert into timetable_slots (tenant_id, branch_program_id, branch_id, section_id, subject_id, weekday, starts_at, ends_at, created_by_user_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
      [
        ids.alpha,
        ids.pSchool,
        ids.north,
        section,
        ids.maths,
        isoWeekday(TODAY),
        start,
        end,
        owner.userId,
      ],
    );
  // A draft period for 5A that must never show.
  await sql(
    "update timetable_slots set status = 'published', published_by_user_id = $1, published_at = now() where tenant_id = $2",
    [owner.userId, ids.alpha],
  );
  await sql(
    "insert into timetable_slots (tenant_id, branch_program_id, branch_id, section_id, subject_id, weekday, starts_at, ends_at, created_by_user_id) values ($1, $2, $3, $4, $5, $6, '12:00', '12:40', $7)",
    [
      ids.alpha,
      ids.pSchool,
      ids.north,
      ids.secA,
      ids.maths,
      isoWeekday(TODAY),
      owner.userId,
    ],
  );
  // Homework: one published for 5A, one published for 5B, one draft for 5A.
  for (const [section, title, publish] of [
    [ids.secA, "Fractions worksheet", true],
    [ids.secB, "Decimals worksheet", true],
    [ids.secA, "Draft worksheet", false],
  ] as const) {
    const [item] = await sql<{ id: string }>(
      "insert into learning_items (tenant_id, kind, branch_program_id, branch_id, subject_id, title, body, created_by_user_id) values ($1, 'homework', $2, $3, $4, $5, 'Do questions 1 to 10.', $6) returning id",
      [ids.alpha, ids.pSchool, ids.north, ids.maths, title, owner.userId],
    );
    await sql(
      "insert into resource_assignments (tenant_id, item_id, branch_program_id, branch_id, section_id) values ($1, $2, $3, $4, $5)",
      [ids.alpha, item!.id, ids.pSchool, ids.north, section],
    );
    if (publish)
      await sql(
        "update learning_items set status = 'published', published_by_user_id = $1, published_at = now() where id = $2",
        [owner.userId, item!.id],
      );
    ids[title] = item!.id;
  }
}, 120_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("Phase 47: student login", () => {
  it("the institute invites an enrolled student; the setup link goes out; only staff with students.portal", async () => {
    await expect(
      createStudentPortalAccess(handle.db, teacher, accounts, ids.studentA!, {
        email: "asha.student@example.in",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await createStudentPortalAccess(handle.db, owner, accounts, ids.studentA!, {
      email: "asha.student@example.in",
    });
    expect(sent).toContain("asha.student@example.in");
    expect(
      await getStudentPortalAccess(handle.db, owner, ids.studentA!),
    ).toEqual({ status: "active", email: "asha.student@example.in" });
    await expect(
      createStudentPortalAccess(handle.db, owner, accounts, ids.studentA!, {
        email: "asha.other@example.in",
      }),
    ).rejects.toBeInstanceOf(StudentAlreadyHasPortalError);
    await createStudentPortalAccess(handle.db, owner, accounts, ids.studentB!, {
      email: "bilal.student@example.in",
    });

    const student = await signedIn("asha.student@example.in");
    expect(can(student, "portal.student.access")).toBe(true);
    for (const key of [
      "fees.read",
      "students.read",
      "attendance.read",
      "portal.parent.access",
      "portal.admin.access",
    ] as const)
      expect(can(student, key)).toBe(false);
    // Another institute cannot touch this student.
    await expect(
      createStudentPortalAccess(handle.db, ownerBeta, accounts, ids.studentA!, {
        email: "x@example.in",
      }),
    ).rejects.toThrow();
  });

  it("a student sees only their own published timetable, homework and results", async () => {
    const asha = await signedIn("asha.student@example.in");
    const bilal = await signedIn("bilal.student@example.in");
    expect((await whoAmI(handle.db, asha))!.studentId).toBe(ids.studentA);

    const timetable = await myTimetable(handle.db, asha);
    expect(timetable!.map((p) => [p.groupName, p.startsAt])).toEqual([
      ["Class 5 A", "09:00"],
    ]);
    expect(
      (await myTimetable(handle.db, bilal))!.map((p) => p.groupName),
    ).toEqual(["Class 5 B"]);

    expect((await myLearning(handle.db, asha))!.map((i) => i.title)).toEqual([
      "Fractions worksheet",
    ]);
    // Bilal's item, by id, is not Asha's to open.
    expect(
      await myLearningFile(
        handle.db,
        new MockStorage("test-secret"),
        asha,
        ids["Decimals worksheet"]!,
      ),
    ).toBeNull();

    const results = await myResults(handle.db, asha);
    expect(results!.studentId).toBe(ids.studentA);
    expect(results!.enrollments.flatMap((e) => e.results)).toEqual([]);
  });

  it("revoking removes access at once; a staff or parent sign-in is never reused for a student", async () => {
    await revokeStudentPortalAccess(handle.db, owner, ids.studentB!);
    const [user] = await sql<{ id: string }>(
      "select id from users where email = $1",
      ["bilal.student@example.in"],
    );
    const result = await resolveAccess(handle.db, {
      userId: user!.id,
      tenantId: ids.alpha!,
    });
    expect(result.ok).toBe(false);

    await expect(
      createStudentPortalAccess(handle.db, owner, accounts, ids.studentB!, {
        email: "teacher@example.in",
      }),
    ).rejects.toBeInstanceOf(PortalAccountUnavailableError);

    // The database refuses one membership for both a guardian and a student.
    const [asha] = await sql<{ membership_id: string }>(
      "select membership_id from students where id = $1",
      [ids.studentA],
    );
    const { id: guardianId } = await createGuardian(handle.db, owner, {
      fullName: "Parent Of Asha",
      phone: "98765 43210",
    });
    await expect(
      sql("update guardians set membership_id = $1 where id = $2", [
        asha!.membership_id,
        guardianId,
      ]),
    ).rejects.toThrow(/already belongs to a student/);
  });

  it("a young student uses the parent's login and the parent chooses the child", async () => {
    const { id: guardianId } = await createGuardian(handle.db, owner, {
      fullName: "Parent Of Bilal",
      phone: "98765 43211",
    });
    const { id: linkId } = await linkGuardian(handle.db, owner, {
      studentId: ids.studentB!,
      guardianId,
      details: {
        relationshipType: "mother",
        isPrimaryContact: true,
        mayReceiveMessages: true,
        permittedAccess: ["homework"],
      },
    });
    await verifyLink(handle.db, owner, linkId, "in_person");
    await createGuardianPortalAccess(handle.db, owner, accounts, guardianId, {
      email: "bilal.parent@example.in",
    });
    const parent = await signedIn("bilal.parent@example.in");
    const timetable = await getMyChildTimetable(
      handle.db,
      parent,
      ids.studentB!,
    );
    expect(timetable!.periods.map((p) => p.groupName)).toEqual(["Class 5 B"]);
    expect(
      await getMyChildTimetable(handle.db, parent, ids.studentA!),
    ).toBeNull();
    // The student-portal functions refuse a parent.
    await expect(whoAmI(handle.db, parent)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
  });
});
