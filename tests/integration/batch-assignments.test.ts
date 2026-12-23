import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { ZodError } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import {
  AlreadyAssignedError,
  AssignmentEnrollmentNotActiveError,
  AssignmentEnrollmentNotFoundError,
  AssignmentMismatchError,
  AssignmentNotFoundError,
  CoachingArchivedError,
  CoachingNotFoundError,
  archiveBatch,
  assignEnrollmentToBatch,
  createBatch,
  createCourse,
  endBatchAssignment,
  listAssignmentsForEnrollment,
  moveEnrollmentBetweenBatches,
} from "@/modules/academics-coaching";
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
import { templateClause } from "./template-db";

/**
 * Phase 13B.1 acceptance tests on a real, throwaway PostgreSQL database: assigning enrollments to coaching batches,
 * what the database itself refuses on raw SQL, the scope and tenant matrix, and parallel duplicate assignment.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_assign_${process.pid}_${Date.now()}`;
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
let assistantNorth: AccessContext; // branch-limited to north
let teacher: AccessContext; // no enrollment management
let accountant: AccessContext; // no enrollment management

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
const slot = { weekday: 1, startsAt: "09:00", endsAt: "10:00" };

const makeCourse = async (pair = ids.pNorthCoaching) =>
  (
    await createCourse(handle.db, owner, {
      branchProgramId: pair,
      name: unique("Course"),
    })
  ).id;
const makeBatch = async (courseId: string) =>
  (
    await createBatch(handle.db, owner, {
      courseId,
      name: unique("Batch"),
      slots: [slot],
    })
  ).id;
async function makeEnrollment(
  pair = ids.pNorthCoaching,
  branch = ids.north,
  tenant = ids.alpha,
  activator = owner.userId,
) {
  const [student] = await sql<{ id: string }>(
    "insert into students (tenant_id, full_name) values ($1, $2) returning id",
    [tenant, unique("Pupil")],
  );
  const [row] = await sql<{ id: string }>(
    "insert into student_enrollments (tenant_id, student_id, branch_program_id, branch_id, activated_by_user_id) values ($1, $2, $3, $4, $5) returning id",
    [tenant, student!.id, pair, branch, activator],
  );
  return row!.id;
}
/** A north coaching course with one batch and one active coaching enrollment. */
async function fixture() {
  const courseId = await makeCourse();
  const batchId = await makeBatch(courseId);
  const enrollmentId = await makeEnrollment();
  return { courseId, batchId, enrollmentId };
}
const openRows = (enrollmentId: string) =>
  sql<{ batch_id: string }>(
    "select batch_id from enrollment_batch_assignments where enrollment_id = $1 and ended_at is null order by batch_id",
    [enrollmentId],
  );

const rawInsert =
  "insert into enrollment_batch_assignments (tenant_id, enrollment_id, batch_id, course_id, branch_program_id, branch_id, assigned_by_user_id) values ($1, $2, $3, $4, $5, $6, $7) returning id";
const rawParams = (
  f: { enrollmentId: string; batchId: string; courseId: string },
  pair = ids.pNorthCoaching,
  branch = ids.north,
) => [
  ids.alpha,
  f.enrollmentId,
  f.batchId,
  f.courseId,
  pair,
  branch,
  owner.userId,
];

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
  const assistantId = await member(
    ids.alpha,
    "assistant-north@example.in",
    "admission_assistant",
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
  ids.pNorthCoaching = (
    await offerProgramAtBranch(handle.db, owner, {
      branchId: ids.north,
      programId: ids.coaching,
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
      code: "coaching",
      name: "Coaching",
      academicModel: "coaching",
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
    { tenantId: ids.alpha, userId: assistantId, branchIds: [ids.north] },
    script,
  );
  assistantNorth = await contextOf(assistantId, ids.alpha);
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

describe("assigning, moving and ending", () => {
  it("assigns once, reports no change on repeat, and writes an audit row", async () => {
    const f = await fixture();
    const first = await assignEnrollmentToBatch(handle.db, owner, {
      enrollmentId: f.enrollmentId,
      batchId: f.batchId,
      reason: "joined the morning batch",
    });
    expect(first.change).toBe("assigned");
    const again = await assignEnrollmentToBatch(handle.db, owner, {
      enrollmentId: f.enrollmentId,
      batchId: f.batchId,
    });
    expect(again).toEqual({ change: "none", id: first.id });
    expect(await openRows(f.enrollmentId)).toHaveLength(1);
    expect(
      await count(
        "audit_logs",
        `action = 'enrollment_batch_assignment.assigned' and resource_id = '${first.id}' and reason = 'joined the morning batch'`,
      ),
    ).toBe(1);
  });

  it("lets one enrollment sit in several batches, even of one course", async () => {
    const f = await fixture();
    const second = await makeBatch(f.courseId);
    const other = await makeBatch(await makeCourse());
    for (const batchId of [f.batchId, second, other]) {
      await assignEnrollmentToBatch(handle.db, owner, {
        enrollmentId: f.enrollmentId,
        batchId,
      });
    }
    expect(await openRows(f.enrollmentId)).toHaveLength(3);
    const listed = await listAssignmentsForEnrollment(
      handle.db,
      owner,
      f.enrollmentId,
    );
    expect(listed.filter((row) => row.current)).toHaveLength(3);
  });

  it("moves: the old row ends as 'moved', the new one starts, history is kept", async () => {
    const f = await fixture();
    const target = await makeBatch(f.courseId);
    await assignEnrollmentToBatch(handle.db, owner, {
      enrollmentId: f.enrollmentId,
      batchId: f.batchId,
    });
    const moved = await moveEnrollmentBetweenBatches(handle.db, owner, {
      enrollmentId: f.enrollmentId,
      fromBatchId: f.batchId,
      toBatchId: target,
      reason: "timing clash",
    });
    expect(moved.change).toBe("moved");
    expect((await openRows(f.enrollmentId)).map((r) => r.batch_id)).toEqual([
      target,
    ]);
    const [old] = await sql<{ end_reason: string; ended_by_user_id: string }>(
      "select end_reason, ended_by_user_id from enrollment_batch_assignments where enrollment_id = $1 and batch_id = $2",
      [f.enrollmentId, f.batchId],
    );
    expect(old).toEqual({
      end_reason: "moved",
      ended_by_user_id: owner.userId,
    });
    const history = await listAssignmentsForEnrollment(
      handle.db,
      owner,
      f.enrollmentId,
    );
    expect(history).toHaveLength(2);
    expect(history.filter((row) => row.current)).toHaveLength(1);
    expect(
      await count(
        "audit_logs",
        `action = 'enrollment_batch_assignment.moved' and resource_id = '${moved.id}'`,
      ),
    ).toBe(1);
  });

  it("refuses odd moves", async () => {
    const f = await fixture();
    const other = await makeBatch(f.courseId);
    await expect(
      moveEnrollmentBetweenBatches(handle.db, owner, {
        enrollmentId: f.enrollmentId,
        fromBatchId: f.batchId,
        toBatchId: other,
      }),
    ).rejects.toBeInstanceOf(AssignmentNotFoundError);
    await assignEnrollmentToBatch(handle.db, owner, {
      enrollmentId: f.enrollmentId,
      batchId: f.batchId,
    });
    await assignEnrollmentToBatch(handle.db, owner, {
      enrollmentId: f.enrollmentId,
      batchId: other,
    });
    await expect(
      moveEnrollmentBetweenBatches(handle.db, owner, {
        enrollmentId: f.enrollmentId,
        fromBatchId: f.batchId,
        toBatchId: other,
      }),
    ).rejects.toBeInstanceOf(AlreadyAssignedError);
    const same = await moveEnrollmentBetweenBatches(handle.db, owner, {
      enrollmentId: f.enrollmentId,
      fromBatchId: f.batchId,
      toBatchId: f.batchId,
    });
    expect(same.change).toBe("none");
  });

  it("ends with a required reason, keeps the row, and allows assigning again later", async () => {
    const f = await fixture();
    await assignEnrollmentToBatch(handle.db, owner, {
      enrollmentId: f.enrollmentId,
      batchId: f.batchId,
    });
    await expect(
      endBatchAssignment(handle.db, owner, {
        enrollmentId: f.enrollmentId,
        batchId: f.batchId,
        reason: "   ",
      }),
    ).rejects.toBeInstanceOf(ZodError);
    expect(
      await endBatchAssignment(handle.db, owner, {
        enrollmentId: f.enrollmentId,
        batchId: f.batchId,
        reason: "left the course",
      }),
    ).toEqual({ change: "ended" });
    expect(
      await endBatchAssignment(handle.db, owner, {
        enrollmentId: f.enrollmentId,
        batchId: f.batchId,
        reason: "again",
      }),
    ).toEqual({ change: "none" });
    expect(await openRows(f.enrollmentId)).toHaveLength(0);
    expect(
      await count(
        "enrollment_batch_assignments",
        `enrollment_id = '${f.enrollmentId}' and end_reason = 'ended'`,
      ),
    ).toBe(1);
    await assignEnrollmentToBatch(handle.db, owner, {
      enrollmentId: f.enrollmentId,
      batchId: f.batchId,
    });
    expect(
      await count(
        "enrollment_batch_assignments",
        `enrollment_id = '${f.enrollmentId}'`,
      ),
    ).toBe(2);
  });

  it("lets a student leave an archived batch, by move or by ending", async () => {
    const f = await fixture();
    const target = await makeBatch(f.courseId);
    await assignEnrollmentToBatch(handle.db, owner, {
      enrollmentId: f.enrollmentId,
      batchId: f.batchId,
    });
    await archiveBatch(handle.db, owner, f.batchId);
    const moved = await moveEnrollmentBetweenBatches(handle.db, owner, {
      enrollmentId: f.enrollmentId,
      fromBatchId: f.batchId,
      toBatchId: target,
    });
    expect(moved.change).toBe("moved");
    const g = await fixture();
    await assignEnrollmentToBatch(handle.db, owner, {
      enrollmentId: g.enrollmentId,
      batchId: g.batchId,
    });
    await archiveBatch(handle.db, owner, g.batchId);
    expect(
      await endBatchAssignment(handle.db, owner, {
        enrollmentId: g.enrollmentId,
        batchId: g.batchId,
        reason: "batch closed",
      }),
    ).toEqual({ change: "ended" });
  });
});

describe("what the service refuses", () => {
  it("refuses a school enrollment", async () => {
    const f = await fixture();
    const school = await makeEnrollment(ids.pNorthSchool);
    await expect(
      assignEnrollmentToBatch(handle.db, owner, {
        enrollmentId: school,
        batchId: f.batchId,
      }),
    ).rejects.toBeInstanceOf(AssignmentMismatchError);
    expect(await openRows(school)).toHaveLength(0);
  });

  it("refuses an enrollment that is not active", async () => {
    const f = await fixture();
    await sql(
      "update student_enrollments set status = 'withdrawn' where id = $1",
      [f.enrollmentId],
    );
    await expect(
      assignEnrollmentToBatch(handle.db, owner, {
        enrollmentId: f.enrollmentId,
        batchId: f.batchId,
      }),
    ).rejects.toBeInstanceOf(AssignmentEnrollmentNotActiveError);
  });

  it("refuses an archived batch and a batch that does not exist", async () => {
    const f = await fixture();
    await archiveBatch(handle.db, owner, f.batchId);
    await expect(
      assignEnrollmentToBatch(handle.db, owner, {
        enrollmentId: f.enrollmentId,
        batchId: f.batchId,
      }),
    ).rejects.toBeInstanceOf(CoachingArchivedError);
    await expect(
      assignEnrollmentToBatch(handle.db, owner, {
        enrollmentId: f.enrollmentId,
        batchId: randomUUID(),
      }),
    ).rejects.toBeInstanceOf(CoachingNotFoundError);
  });

  it("refuses an enrollment of another branch program (cross-branch)", async () => {
    const f = await fixture();
    const southEnrollment = await makeEnrollment(ids.pSouthCoaching, ids.south);
    await expect(
      assignEnrollmentToBatch(handle.db, owner, {
        enrollmentId: southEnrollment,
        batchId: f.batchId,
      }),
    ).rejects.toBeInstanceOf(AssignmentMismatchError);
  });
});

describe("permissions, branches and tenants", () => {
  it("needs enrollment management", async () => {
    const f = await fixture();
    for (const who of [teacher, accountant]) {
      await expect(
        assignEnrollmentToBatch(handle.db, who, {
          enrollmentId: f.enrollmentId,
          batchId: f.batchId,
        }),
      ).rejects.toBeInstanceOf(AccessDeniedError);
    }
  });

  it("keeps a branch-limited admission assistant inside the branch", async () => {
    const f = await fixture();
    expect(
      (
        await assignEnrollmentToBatch(handle.db, assistantNorth, {
          enrollmentId: f.enrollmentId,
          batchId: f.batchId,
        })
      ).change,
    ).toBe("assigned");
    const southCourse = await makeCourse(ids.pSouthCoaching);
    const southBatch = await makeBatch(southCourse);
    await expect(
      assignEnrollmentToBatch(handle.db, assistantNorth, {
        enrollmentId: f.enrollmentId,
        batchId: southBatch,
      }),
    ).rejects.toBeInstanceOf(CoachingNotFoundError);
    const southEnrollment = await makeEnrollment(ids.pSouthCoaching, ids.south);
    await expect(
      assignEnrollmentToBatch(handle.db, assistantNorth, {
        enrollmentId: southEnrollment,
        batchId: f.batchId,
      }),
    ).rejects.toBeInstanceOf(AssignmentEnrollmentNotFoundError);
    await expect(
      listAssignmentsForEnrollment(handle.db, assistantNorth, southEnrollment),
    ).rejects.toBeInstanceOf(AssignmentEnrollmentNotFoundError);
  });

  it("treats another institute's batch or enrollment as not found", async () => {
    const f = await fixture();
    const betaCourse = (
      await createCourse(handle.db, ownerBeta, {
        branchProgramId: ids.pBeta,
        name: unique("Beta course"),
      })
    ).id;
    const betaBatch = (
      await createBatch(handle.db, ownerBeta, {
        courseId: betaCourse,
        name: unique("Beta batch"),
        slots: [slot],
      })
    ).id;
    const betaEnrollment = await makeEnrollment(
      ids.pBeta,
      ids.betaBranch,
      ids.beta,
      ownerBeta.userId,
    );
    await expect(
      assignEnrollmentToBatch(handle.db, ownerBeta, {
        enrollmentId: betaEnrollment,
        batchId: f.batchId,
      }),
    ).rejects.toBeInstanceOf(CoachingNotFoundError);
    await expect(
      assignEnrollmentToBatch(handle.db, owner, {
        enrollmentId: betaEnrollment,
        batchId: f.batchId,
      }),
    ).rejects.toBeInstanceOf(AssignmentEnrollmentNotFoundError);
    await expect(
      assignEnrollmentToBatch(handle.db, owner, {
        enrollmentId: f.enrollmentId,
        batchId: betaBatch,
      }),
    ).rejects.toBeInstanceOf(CoachingNotFoundError);
  });
});

describe("parallel requests", () => {
  it("creates exactly one open row when the same assignment is made many times at once", async () => {
    const f = await fixture();
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        assignEnrollmentToBatch(handle.db, owner, {
          enrollmentId: f.enrollmentId,
          batchId: f.batchId,
        }),
      ),
    );
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    const changes = results.map((r) =>
      r.status === "fulfilled" ? r.value.change : "failed",
    );
    expect(changes.filter((c) => c === "assigned")).toHaveLength(1);
    expect(await openRows(f.enrollmentId)).toHaveLength(1);
  });
});

describe("what the database itself refuses on raw SQL", () => {
  it("refuses a second open row for the same enrollment and batch", async () => {
    const f = await fixture();
    await handle.pool.query(rawInsert, rawParams(f));
    await rawFails(
      rawInsert,
      rawParams(f),
      /enrollment_batch_assignments_open_key/,
    );
  });

  it("refuses an enrollment that is not active", async () => {
    const f = await fixture();
    await sql(
      "update student_enrollments set status = 'withdrawn' where id = $1",
      [f.enrollmentId],
    );
    await rawFails(
      rawInsert,
      rawParams(f),
      /only active enrollments can be assigned to a batch/,
    );
  });

  it("refuses an archived batch", async () => {
    const f = await fixture();
    await archiveBatch(handle.db, owner, f.batchId);
    await rawFails(
      rawInsert,
      rawParams(f),
      /an archived batch cannot receive new assignments/,
    );
  });

  it("refuses a row that starts already ended", async () => {
    const f = await fixture();
    await rawFails(
      "insert into enrollment_batch_assignments (tenant_id, enrollment_id, batch_id, course_id, branch_program_id, branch_id, assigned_by_user_id, ended_at, ended_by_user_id, end_reason) values ($1, $2, $3, $4, $5, $6, $7, now(), $7, 'ended')",
      rawParams(f),
      /a new batch assignment cannot start already ended/,
    );
  });

  it("refuses a batch paired with another course", async () => {
    const f = await fixture();
    const otherCourse = await makeCourse();
    await rawFails(
      rawInsert,
      rawParams({ ...f, courseId: otherCourse }),
      /enrollment_batch_assignments_batch_fk/,
    );
  });

  it("refuses an enrollment and a course in different branches", async () => {
    const f = await fixture();
    const southEnrollment = await makeEnrollment(ids.pSouthCoaching, ids.south);
    await rawFails(
      rawInsert,
      rawParams(
        { ...f, enrollmentId: southEnrollment },
        ids.pSouthCoaching,
        ids.south,
      ),
      /enrollment_batch_assignments_course_fk/,
    );
  });

  it("refuses rows that mix institutes", async () => {
    const f = await fixture();
    const betaEnrollment = await makeEnrollment(
      ids.pBeta,
      ids.betaBranch,
      ids.beta,
      ownerBeta.userId,
    );
    await rawFails(
      rawInsert,
      rawParams(
        { ...f, enrollmentId: betaEnrollment },
        ids.pBeta,
        ids.betaBranch,
      ),
      /only active enrollments can be assigned to a batch|violates foreign key constraint/,
    );
  });

  it("allows only ending on an open row, and nothing on an ended row", async () => {
    const f = await fixture();
    const [row] = await sql<{ id: string }>(rawInsert, rawParams(f));
    await rawFails(
      "update enrollment_batch_assignments set started_at = started_at - interval '1 day' where id = $1",
      [row!.id],
      /the only change allowed on a batch assignment is ending it/,
    );
    await sql(
      "update enrollment_batch_assignments set ended_at = now(), ended_by_user_id = $2, end_reason = 'ended' where id = $1",
      [row!.id, owner.userId],
    );
    await rawFails(
      "update enrollment_batch_assignments set end_reason = 'moved' where id = $1",
      [row!.id],
      /an ended batch assignment is history and cannot change/,
    );
  });

  it("keeps the ended fields consistent and the end reason valid", async () => {
    const f = await fixture();
    const [row] = await sql<{ id: string }>(rawInsert, rawParams(f));
    await rawFails(
      "update enrollment_batch_assignments set ended_at = now(), end_reason = 'ended' where id = $1",
      [row!.id],
      /ended_consistent/,
    );
    await rawFails(
      "update enrollment_batch_assignments set ended_at = now(), ended_by_user_id = $2, end_reason = 'bogus' where id = $1",
      [row!.id, owner.userId],
      /end_reason_valid/,
    );
  });

  it("never deletes", async () => {
    const f = await fixture();
    const [row] = await sql<{ id: string }>(rawInsert, rawParams(f));
    await rawFails(
      "delete from enrollment_batch_assignments where id = $1",
      [row!.id],
      /batch assignments are kept as history and cannot be deleted/,
    );
  });
});
