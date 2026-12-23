import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { ZodError } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import {
  CoachingArchivedError,
  CoachingNotFoundError,
  CourseArchivedParentError,
  CourseUnavailableError,
  DuplicateCoachingNameError,
  NotCoachingProgramError,
  SubjectAlreadyLinkedError,
  SubjectMismatchError,
  archiveBatch,
  archiveCourse,
  createBatch,
  createCourse,
  getBatch,
  getCourse,
  linkSubjectToCourse,
  listBatches,
  listCourseSubjects,
  listCourses,
  renameCourse,
  restoreBatch,
  restoreCourse,
  unlinkSubjectFromCourse,
  updateBatch,
} from "@/modules/academics-coaching";
import {
  PairUnavailableError,
  createSubject,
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
  archiveProgram,
  createBranch,
  createProgram,
  offerProgramAtBranch,
} from "@/modules/organisation";
import { templateClause } from "./template-db";

/**
 * Phase 13A acceptance tests on a real, throwaway PostgreSQL database: coaching courses, batches, weekly timings and
 * subject links, tenant and branch isolation, and what the database itself refuses.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_coach_${process.pid}_${Date.now()}`;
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

let principalNorth: AccessContext; // academics.manage, limited to the north branch
let coordinatorNorth: AccessContext; // academics.read only, limited to north
let teacher: AccessContext;
let accountant: AccessContext; // no academics permission at all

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

async function rawFails(text: string, params: unknown[], pattern: RegExp) {
  await expect(handle.pool.query(text, params)).rejects.toThrow(pattern);
}

let counter = 0;
const unique = (base: string) => `${base} ${++counter}`;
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
  const principalNorthId = await member(
    ids.alpha,
    "principal-north@example.in",
    "principal",
  );
  const coordinatorId = await member(
    ids.alpha,
    "coordinator@example.in",
    "branch_coordinator",
  );
  const teacherId = await member(ids.alpha, "teacher@example.in", "teacher");
  const accountantId = await member(
    ids.alpha,
    "accountant@example.in",
    "accountant",
  );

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
    { tenantId: ids.alpha, userId: principalNorthId, branchIds: [ids.north] },
    script,
  );
  await setBranchScopeUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: coordinatorId, branchIds: [ids.north] },
    script,
  );

  principalNorth = await contextOf(principalNorthId, ids.alpha);
  coordinatorNorth = await contextOf(coordinatorId, ids.alpha);
  teacher = await contextOf(teacherId, ids.alpha);
  accountant = await contextOf(accountantId, ids.alpha);
});

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

const slot = { weekday: 1, startsAt: "16:00", endsAt: "17:30" };
let courseCounter = 0;
const makeCourse = async (ctx = owner, pair = ids.pNorthCoaching) =>
  (
    await createCourse(handle.db, ctx, {
      branchProgramId: pair,
      name: `Course ${++courseCounter} ${Date.now()}`,
    })
  ).id;
const makeBatch = async (
  courseId: string,
  name = unique("Batch"),
  ctx = owner,
) => (await createBatch(handle.db, ctx, { courseId, name, slots: [slot] })).id;
const makeSubject = async (pair = ids.pNorthCoaching, ctx = owner) =>
  (
    await createSubject(handle.db, ctx, {
      branchProgramId: pair,
      name: unique("Subject"),
    })
  ).id;

describe("courses", () => {
  it("creates a course under a coaching program with an audit row", async () => {
    const course = await createCourse(handle.db, owner, {
      branchProgramId: ids.pNorthCoaching,
      name: "  JEE Foundation  ",
    });
    expect(course.name).toBe("JEE Foundation");
    expect(
      await count(
        "audit_logs",
        `action = 'coaching_course.created' and resource_id = '${course.id}'`,
      ),
    ).toBe(1);
  });

  it("refuses a school program in the service and in the database", async () => {
    await expect(
      createCourse(handle.db, owner, {
        branchProgramId: ids.pNorthSchool,
        name: "Nope",
      }),
    ).rejects.toBeInstanceOf(NotCoachingProgramError);
    await rawFails(
      `insert into coaching_courses (tenant_id, branch_id, branch_program_id, name) values ($1, $2, $3, 'Raw')`,
      [ids.alpha, ids.north, ids.pNorthSchool],
      /coaching courses are only allowed under coaching programs/,
    );
  });

  it("refuses to move an existing course onto a school program in the database", async () => {
    const id = await makeCourse();
    await rawFails(
      `update coaching_courses set branch_program_id = $1, branch_id = $2 where id = $3`,
      [ids.pNorthSchool, ids.north, id],
      /coaching courses are only allowed under coaching programs/,
    );
  });

  it("gives a friendly duplicate error, ignoring letter case", async () => {
    const name = `Dup ${Date.now()}`;
    await createCourse(handle.db, owner, {
      branchProgramId: ids.pNorthCoaching,
      name,
    });
    await expect(
      createCourse(handle.db, owner, {
        branchProgramId: ids.pNorthCoaching,
        name: name.toUpperCase(),
      }),
    ).rejects.toBeInstanceOf(DuplicateCoachingNameError);
  });

  it("validates the name", async () => {
    await expect(
      createCourse(handle.db, owner, {
        branchProgramId: ids.pNorthCoaching,
        name: "   ",
      }),
    ).rejects.toBeInstanceOf(ZodError);
  });

  it("renames, reports no change, and refuses a duplicate", async () => {
    const id = await makeCourse();
    const other = await makeCourse();
    expect(
      await renameCourse(handle.db, owner, id, { name: `Renamed ${id}` }),
    ).toEqual({ change: "updated" });
    expect(
      await renameCourse(handle.db, owner, id, { name: `Renamed ${id}` }),
    ).toEqual({ change: "none" });
    const target = (await getCourse(handle.db, owner, other))!.name;
    await expect(
      renameCourse(handle.db, owner, id, { name: target.toLowerCase() }),
    ).rejects.toBeInstanceOf(DuplicateCoachingNameError);
  });

  it("archives and restores, hiding archived courses from the default list", async () => {
    const id = await makeCourse();
    expect(await archiveCourse(handle.db, owner, id)).toEqual({
      change: "archived",
    });
    expect(await archiveCourse(handle.db, owner, id)).toEqual({
      change: "none",
    });
    expect((await listCourses(handle.db, owner)).some((c) => c.id === id)).toBe(
      false,
    );
    expect(
      (await listCourses(handle.db, owner, { includeArchived: true })).some(
        (c) => c.id === id,
      ),
    ).toBe(true);
    await expect(
      renameCourse(handle.db, owner, id, { name: "Late" }),
    ).rejects.toBeInstanceOf(CoachingArchivedError);
    expect(await restoreCourse(handle.db, owner, id)).toEqual({
      change: "restored",
    });
  });

  it("cannot restore a course whose program is archived", async () => {
    const program = (
      await createProgram(handle.db, owner, {
        code: `c${Date.now()}`,
        name: "Temp coaching",
        academicModel: "coaching",
      })
    ).id;
    const pair = (
      await offerProgramAtBranch(handle.db, owner, {
        branchId: ids.north,
        programId: program,
      })
    ).id;
    const id = await makeCourse(owner, pair);
    await archiveCourse(handle.db, owner, id);
    await archiveProgram(handle.db, owner, program);
    await expect(restoreCourse(handle.db, owner, id)).rejects.toBeInstanceOf(
      PairUnavailableError,
    );
  });
});

describe("batches and timings", () => {
  it("creates a batch with its weekly slots and lists it", async () => {
    const course = await makeCourse();
    const batch = await createBatch(handle.db, owner, {
      courseId: course,
      name: "Morning",
      capacity: 30,
      slots: [
        { weekday: 3, startsAt: "07:00", endsAt: "08:30", room: "A1" },
        { weekday: 1, startsAt: "07:00", endsAt: "08:30" },
      ],
    });
    const detail = (await getBatch(handle.db, owner, batch.id))!;
    expect(detail.capacity).toBe(30);
    expect(detail.slots.map((s) => [s.weekday, s.startsAt, s.endsAt])).toEqual([
      [1, "07:00", "08:30"],
      [3, "07:00", "08:30"],
    ]);
    expect(detail.slots[1]!.room).toBe("A1");
    expect(
      (await listBatches(handle.db, owner, { courseId: course })).map(
        (b) => b.name,
      ),
    ).toEqual(["Morning"]);
  });

  it("refuses a bad schedule: none, overlapping, or ending before it starts", async () => {
    const course = await makeCourse();
    for (const slots of [
      [],
      [slot, { ...slot, startsAt: "17:00", endsAt: "18:00" }],
      [{ ...slot, endsAt: "15:00" }],
    ]) {
      await expect(
        createBatch(handle.db, owner, {
          courseId: course,
          name: unique("Bad"),
          slots,
        }),
      ).rejects.toBeInstanceOf(ZodError);
    }
  });

  it("the database refuses a bad slot even when the service is bypassed", async () => {
    const batch = await makeBatch(await makeCourse());
    await rawFails(
      `insert into coaching_batch_slots (tenant_id, batch_id, weekday, starts_at, ends_at) values ($1, $2, 9, '10:00', '11:00')`,
      [ids.alpha, batch],
      /coaching_batch_slots_weekday/,
    );
    await rawFails(
      `insert into coaching_batch_slots (tenant_id, batch_id, weekday, starts_at, ends_at) values ($1, $2, 2, '11:00', '10:00')`,
      [ids.alpha, batch],
      /coaching_batch_slots_order/,
    );
  });

  it("gives a friendly duplicate error within a course but allows the name in another", async () => {
    const course = await makeCourse();
    await makeBatch(course, "Evening");
    await expect(
      createBatch(handle.db, owner, {
        courseId: course,
        name: "EVENING",
        slots: [slot],
      }),
    ).rejects.toBeInstanceOf(DuplicateCoachingNameError);
    await makeBatch(await makeCourse(), "Evening");
  });

  it("refuses a batch under an archived, missing or out-of-branch course with one answer", async () => {
    const archived = await makeCourse();
    await archiveCourse(handle.db, owner, archived);
    for (const [ctx, courseId] of [
      [owner, archived],
      [owner, "00000000-0000-4000-8000-000000000000"],
    ] as const) {
      await expect(
        createBatch(handle.db, ctx, { courseId, name: "X", slots: [slot] }),
      ).rejects.toBeInstanceOf(CourseUnavailableError);
    }
  });

  it("updates name, capacity and timetable, and writes one audit row", async () => {
    const batchId = await makeBatch(await makeCourse());
    const result = await updateBatch(handle.db, owner, batchId, {
      name: "Weekend",
      capacity: 25,
      slots: [
        { weekday: 6, startsAt: "10:00", endsAt: "12:00" },
        { weekday: 7, startsAt: "10:00", endsAt: "12:00" },
      ],
    });
    expect(result).toEqual({ change: "updated" });
    const detail = (await getBatch(handle.db, owner, batchId))!;
    expect(detail.name).toBe("Weekend");
    expect(detail.capacity).toBe(25);
    expect(detail.slots).toHaveLength(2);
    expect(
      await count(
        "audit_logs",
        `action = 'coaching_batch.updated' and resource_id = '${batchId}'`,
      ),
    ).toBe(1);
  });

  it("reports no change when nothing differs, and can clear the capacity", async () => {
    const batchId = await makeBatch(await makeCourse(), "Same");
    expect(
      await updateBatch(handle.db, owner, batchId, {
        name: "Same",
        slots: [slot],
      }),
    ).toEqual({ change: "none" });
    await updateBatch(handle.db, owner, batchId, {
      name: "Same",
      capacity: 10,
    });
    await updateBatch(handle.db, owner, batchId, {
      name: "Same",
      capacity: null,
    });
    expect((await getBatch(handle.db, owner, batchId))!.capacity).toBeNull();
  });

  it("refuses a duplicate name on rename", async () => {
    const course = await makeCourse();
    await makeBatch(course, "Alpha");
    const second = await makeBatch(course, "Beta");
    await expect(
      updateBatch(handle.db, owner, second, { name: "alpha" }),
    ).rejects.toBeInstanceOf(DuplicateCoachingNameError);
    // A failed update leaves the timetable untouched.
    expect((await getBatch(handle.db, owner, second))!.slots).toHaveLength(1);
  });

  it("archives and restores a batch, and blocks restore under an archived course", async () => {
    const course = await makeCourse();
    const batchId = await makeBatch(course);
    expect(await archiveBatch(handle.db, owner, batchId)).toEqual({
      change: "archived",
    });
    await expect(
      updateBatch(handle.db, owner, batchId, { name: "Late" }),
    ).rejects.toBeInstanceOf(CoachingArchivedError);
    expect(
      (await listBatches(handle.db, owner, { courseId: course })).length,
    ).toBe(0);
    expect(
      (
        await listBatches(handle.db, owner, {
          courseId: course,
          includeArchived: true,
        })
      ).length,
    ).toBe(1);
    await archiveCourse(handle.db, owner, course);
    await expect(
      restoreBatch(handle.db, owner, batchId),
    ).rejects.toBeInstanceOf(CourseArchivedParentError);
    await restoreCourse(handle.db, owner, course);
    expect(await restoreBatch(handle.db, owner, batchId)).toEqual({
      change: "restored",
    });
  });
});

describe("subject links", () => {
  it("links and unlinks a subject of the same program", async () => {
    const course = await makeCourse();
    const subject = await makeSubject();
    expect(
      await linkSubjectToCourse(handle.db, owner, course, subject),
    ).toEqual({ change: "linked" });
    expect(
      (await listCourseSubjects(handle.db, owner, course)).map(
        (s) => s.subjectId,
      ),
    ).toEqual([subject]);
    await expect(
      linkSubjectToCourse(handle.db, owner, course, subject),
    ).rejects.toBeInstanceOf(SubjectAlreadyLinkedError);
    expect(
      await unlinkSubjectFromCourse(handle.db, owner, course, subject),
    ).toEqual({ change: "unlinked" });
    expect(
      await unlinkSubjectFromCourse(handle.db, owner, course, subject),
    ).toEqual({ change: "none" });
  });

  it("refuses a subject from another program or an archived subject", async () => {
    const course = await makeCourse();
    const schoolSubject = await makeSubject(ids.pNorthSchool);
    await expect(
      linkSubjectToCourse(handle.db, owner, course, schoolSubject),
    ).rejects.toBeInstanceOf(SubjectMismatchError);
    const archived = await makeSubject();
    await handle.pool.query(
      "update subjects set archived_at = now() where id = $1",
      [archived],
    );
    await expect(
      linkSubjectToCourse(handle.db, owner, course, archived),
    ).rejects.toBeInstanceOf(SubjectMismatchError);
  });

  it("the database refuses a link across programs even when the service is bypassed", async () => {
    const course = await makeCourse();
    const schoolSubject = await makeSubject(ids.pNorthSchool);
    await rawFails(
      `insert into coaching_course_subjects (tenant_id, course_id, subject_id, branch_program_id) values ($1, $2, $3, $4)`,
      [ids.alpha, course, schoolSubject, ids.pNorthCoaching],
      /coaching_course_subjects_subject_fk/,
    );
  });
});

describe("permissions, branches and institutes", () => {
  it("lets a reader see but not change", async () => {
    const course = await makeCourse();
    expect((await listCourses(handle.db, teacher)).length).toBeGreaterThan(0);
    await expect(
      createCourse(handle.db, teacher, {
        branchProgramId: ids.pNorthCoaching,
        name: "Teacher course",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      archiveCourse(handle.db, coordinatorNorth, course),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(listCourses(handle.db, accountant)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    await expect(listBatches(handle.db, accountant)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
  });

  it("hides another institute's courses and batches and treats them as not found", async () => {
    const course = await makeCourse();
    const batchId = await makeBatch(course);
    expect(await getCourse(handle.db, ownerBeta, course)).toBeNull();
    expect(await getBatch(handle.db, ownerBeta, batchId)).toBeNull();
    expect(
      (await listCourses(handle.db, ownerBeta)).some((c) => c.id === course),
    ).toBe(false);
    await expect(
      archiveCourse(handle.db, ownerBeta, course),
    ).rejects.toBeInstanceOf(CoachingNotFoundError);
    await expect(
      archiveBatch(handle.db, ownerBeta, batchId),
    ).rejects.toBeInstanceOf(CoachingNotFoundError);
    await expect(
      updateBatch(handle.db, ownerBeta, batchId, { name: "Hijack" }),
    ).rejects.toBeInstanceOf(CoachingNotFoundError);
  });

  it("keeps a branch-limited person inside their branches", async () => {
    // principalNorth works only in the north branch; a south coaching course is outside it.
    const southProgram = (
      await offerProgramAtBranch(handle.db, owner, {
        branchId: ids.south,
        programId: ids.coaching,
      })
    ).id;
    const southCourse = await makeCourse(owner, southProgram);
    const southBatch = await makeBatch(southCourse);
    const northCourse = await makeCourse();
    expect(
      (await listCourses(handle.db, principalNorth)).some(
        (c) => c.id === southCourse,
      ),
    ).toBe(false);
    expect(
      (await listCourses(handle.db, principalNorth)).some(
        (c) => c.id === northCourse,
      ),
    ).toBe(true);
    expect(await getBatch(handle.db, principalNorth, southBatch)).toBeNull();
    await expect(
      createCourse(handle.db, principalNorth, {
        branchProgramId: southProgram,
        name: "Out of reach",
      }),
    ).rejects.toBeInstanceOf(PairUnavailableError);
    await expect(
      createBatch(handle.db, principalNorth, {
        courseId: southCourse,
        name: "Out of reach",
        slots: [slot],
      }),
    ).rejects.toBeInstanceOf(CourseUnavailableError);
    await expect(
      archiveBatch(handle.db, principalNorth, southBatch),
    ).rejects.toBeInstanceOf(CoachingNotFoundError);
    await expect(
      linkSubjectToCourse(
        handle.db,
        principalNorth,
        southCourse,
        await makeSubject(southProgram),
      ),
    ).rejects.toBeInstanceOf(CoachingNotFoundError);
  });
});
