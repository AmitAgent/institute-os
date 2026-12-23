import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import {
  CoachingNotFoundError,
  archiveBatch,
  assignEnrollmentToBatch,
  createBatch,
  createCourse,
  endBatchAssignment,
  moveEnrollmentBetweenBatches,
  updateBatch,
} from "@/modules/academics-coaching";
import {
  BatchFullError,
  countSeatsInUse,
  getBatchSeats,
} from "@/modules/academics-coaching/seats";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  bootstrapOwnerUnchecked,
  grantMembershipUnchecked,
  setBranchScopeUnchecked,
} from "@/modules/identity-access/membership-store";
import { type AccessContext } from "@/modules/identity-access/policy";
import { setEnrollmentStatus } from "@/modules/students/enrollments";
import { ensureRoleTemplates } from "@/modules/identity-access/role-sync";
import {
  createBranch,
  createProgram,
  offerProgramAtBranch,
} from "@/modules/organisation";
import { templateClause } from "./template-db";

/**
 * Phase 13B.3 acceptance tests on a real, throwaway PostgreSQL database: countSeatsInUse and getBatchSeats.
 * Seat rule: a seat is a current assignment (ended_at is null) whose enrollment is active. Capacity null = no limit.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_seats_${process.pid}_${Date.now()}`;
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
const unique = (base: string) => `${base} ${++counter}`;
const slot = { weekday: 1, startsAt: "09:00", endsAt: "10:00" };

const makeCourse = async (pair = ids.pNorthCoaching) =>
  (
    await createCourse(handle.db, owner, {
      branchProgramId: pair,
      name: unique("Course"),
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
});

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

const makeCapBatch = async (capacity?: number, courseId?: string) =>
  (
    await createBatch(handle.db, owner, {
      courseId: courseId ?? (await makeCourse()),
      name: unique("Batch"),
      capacity,
      slots: [slot],
    })
  ).id;
const seatsOf = (batchId: string) =>
  handle.db.transaction((tx) => countSeatsInUse(tx, ids.alpha, batchId));
const assign = (enrollmentId: string, batchId: string, ctx = owner) =>
  assignEnrollmentToBatch(handle.db, ctx, { enrollmentId, batchId });

describe("countSeatsInUse", () => {
  it("is zero for an empty batch and for an id nothing uses", async () => {
    expect(await seatsOf(await makeCapBatch(5))).toBe(0);
    expect(await seatsOf(randomUUID())).toBe(0);
  });

  it("counts current assignments of active enrollments", async () => {
    const batchId = await makeCapBatch(5);
    await assign(await makeEnrollment(), batchId);
    await assign(await makeEnrollment(), batchId);
    expect(await seatsOf(batchId)).toBe(2);
  });

  it("counts a student once per batch, and one student in two batches takes a seat in each", async () => {
    const courseId = await makeCourse();
    const one = await makeCapBatch(5, courseId);
    const two = await makeCapBatch(5, courseId);
    const enrollmentId = await makeEnrollment();
    await assign(enrollmentId, one);
    await assign(enrollmentId, one); // repeat: no change, no second seat
    await assign(enrollmentId, two);
    expect(await seatsOf(one)).toBe(1);
    expect(await seatsOf(two)).toBe(1);
  });

  it("frees the seat when the assignment ends or the student moves away", async () => {
    const courseId = await makeCourse();
    const from = await makeCapBatch(5, courseId);
    const to = await makeCapBatch(5, courseId);
    const stays = await makeEnrollment();
    const leaves = await makeEnrollment();
    const moves = await makeEnrollment();
    for (const id of [stays, leaves, moves]) await assign(id, from);
    expect(await seatsOf(from)).toBe(3);

    await endBatchAssignment(handle.db, owner, {
      enrollmentId: leaves,
      batchId: from,
      reason: "left",
    });
    expect(await seatsOf(from)).toBe(2);

    await moveEnrollmentBetweenBatches(handle.db, owner, {
      enrollmentId: moves,
      fromBatchId: from,
      toBatchId: to,
    });
    expect(await seatsOf(from)).toBe(1);
    expect(await seatsOf(to)).toBe(1);
  });

  it("frees the seat of a withdrawn enrollment and takes it back when it is active again", async () => {
    const batchId = await makeCapBatch(5);
    const enrollmentId = await makeEnrollment();
    await assign(enrollmentId, batchId);
    await assign(await makeEnrollment(), batchId);
    expect(await seatsOf(batchId)).toBe(2);

    await sql(
      "update student_enrollments set status = 'withdrawn' where id = $1",
      [enrollmentId],
    );
    expect(await seatsOf(batchId)).toBe(1);
    // the assignment row itself is untouched: still open
    expect(
      await count(
        "enrollment_batch_assignments",
        `enrollment_id = '${enrollmentId}' and ended_at is null`,
      ),
    ).toBe(1);

    await sql(
      "update student_enrollments set status = 'active' where id = $1",
      [enrollmentId],
    );
    expect(await seatsOf(batchId)).toBe(2);
  });

  it("does not count a completed enrollment", async () => {
    const batchId = await makeCapBatch(5);
    const enrollmentId = await makeEnrollment();
    await assign(enrollmentId, batchId);
    await sql(
      "update student_enrollments set status = 'completed' where id = $1",
      [enrollmentId],
    );
    expect(await seatsOf(batchId)).toBe(0);
  });

  it("never counts another institute's rows, even for the same batch id", async () => {
    const batchId = await makeCapBatch(5);
    await assign(await makeEnrollment(), batchId);
    expect(
      await handle.db.transaction((tx) =>
        countSeatsInUse(tx, ids.beta, batchId),
      ),
    ).toBe(0);
  });
});

describe("getBatchSeats", () => {
  it("reports capacity, used and free", async () => {
    const batchId = await makeCapBatch(3);
    await assign(await makeEnrollment(), batchId);
    expect(await getBatchSeats(handle.db, owner, batchId)).toEqual({
      batchId,
      capacity: 3,
      used: 1,
      free: 2,
    });
  });

  it("has free = null for a batch with no limit, however many seats are used", async () => {
    const batchId = await makeCapBatch();
    await assign(await makeEnrollment(), batchId);
    await assign(await makeEnrollment(), batchId);
    expect(await getBatchSeats(handle.db, owner, batchId)).toEqual({
      batchId,
      capacity: null,
      used: 2,
      free: null,
    });
  });

  it("reports free = 0 for a full batch, and never goes negative when capacity is cut below use", async () => {
    const batchId = await makeCapBatch(3);
    for (let i = 0; i < 3; i++) await assign(await makeEnrollment(), batchId);
    expect((await getBatchSeats(handle.db, owner, batchId)).free).toBe(0);

    await sql("update coaching_batches set capacity = 1 where id = $1", [
      batchId,
    ]);
    expect(await getBatchSeats(handle.db, owner, batchId)).toMatchObject({
      capacity: 1,
      used: 3,
      free: 0,
    });
  });

  it("follows the batch when capacity is changed or cleared", async () => {
    const batchId = await makeCapBatch(2);
    await assign(await makeEnrollment(), batchId);
    await updateBatch(handle.db, owner, batchId, {
      name: unique("Batch"),
      capacity: 10,
    });
    expect(await getBatchSeats(handle.db, owner, batchId)).toMatchObject({
      capacity: 10,
      used: 1,
      free: 9,
    });
    await updateBatch(handle.db, owner, batchId, {
      name: unique("Batch"),
      capacity: null,
    });
    expect(await getBatchSeats(handle.db, owner, batchId)).toMatchObject({
      capacity: null,
      free: null,
    });
  });

  it("still answers for an archived batch", async () => {
    const batchId = await makeCapBatch(4);
    await assign(await makeEnrollment(), batchId);
    await archiveBatch(handle.db, owner, batchId);
    const seats = await getBatchSeats(handle.db, owner, batchId);
    expect(seats.used).toBe(1);
  });

  it("treats a bad id, a missing batch and another institute's batch as not found", async () => {
    const batchId = await makeCapBatch(4);
    for (const id of ["not-a-uuid", randomUUID()]) {
      await expect(getBatchSeats(handle.db, owner, id)).rejects.toBeInstanceOf(
        CoachingNotFoundError,
      );
    }
    await expect(
      getBatchSeats(handle.db, ownerBeta, batchId),
    ).rejects.toBeInstanceOf(CoachingNotFoundError);
  });

  it("keeps a branch-limited assistant inside the branch ", async () => {
    const north = await makeCapBatch(4);
    expect(
      (await getBatchSeats(handle.db, assistantNorth, north)).capacity,
    ).toBe(4);
    const southBatch = await makeCapBatch(
      4,
      await makeCourse(ids.pSouthCoaching),
    );
    await expect(
      getBatchSeats(handle.db, assistantNorth, southBatch),
    ).rejects.toBeInstanceOf(CoachingNotFoundError);
  });
});

describe("a full batch", () => {
  it("refuses one more assignment or move in with BatchFullError, and accepts it once a seat frees up", async () => {
    const courseId = await makeCourse();
    const small = await makeCapBatch(2, courseId);
    const other = await makeCapBatch(5, courseId);
    const a1 = await makeEnrollment();
    const a2 = await makeEnrollment();
    const a3 = await makeEnrollment();
    await assign(a1, small);
    await assign(a2, small);
    await expect(assign(a3, small)).rejects.toBeInstanceOf(BatchFullError);

    await assign(a3, other);
    await expect(
      moveEnrollmentBetweenBatches(handle.db, owner, {
        enrollmentId: a3,
        fromBatchId: other,
        toBatchId: small,
      }),
    ).rejects.toBeInstanceOf(BatchFullError);
    expect(await seatsOf(small)).toBe(2);

    await sql(
      "update student_enrollments set status = 'withdrawn' where id = $1",
      [a1],
    );
    expect((await assign(a3, small)).change).toBe("assigned");
    expect(await seatsOf(small)).toBe(2);
  });

  it("lets only as many parallel requests in as there are seats", async () => {
    const batchId = await makeCapBatch(3);
    const enrollments = await Promise.all(
      Array.from({ length: 8 }, () => makeEnrollment()),
    );
    const results = await Promise.allSettled(
      enrollments.map((id) => assign(id, batchId)),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    expect(
      results.filter(
        (r) => r.status === "rejected" && r.reason instanceof BatchFullError,
      ),
    ).toHaveLength(5);
    expect(await seatsOf(batchId)).toBe(3);
  });

  it("does not deadlock when an enrollment is reopened while it is assigned into the same batch", async () => {
    for (let i = 0; i < 5; i++) {
      const batchId = await makeCapBatch(5);
      const enrollmentId = await makeEnrollment();
      await assign(enrollmentId, batchId);
      await setEnrollmentStatus(
        handle.db,
        owner,
        enrollmentId,
        "withdrawn",
        "paused for a term",
      );
      const results = await Promise.allSettled([
        setEnrollmentStatus(
          handle.db,
          owner,
          enrollmentId,
          "active",
          "came back",
        ),
        assign(enrollmentId, batchId),
      ]);
      for (const r of results) {
        if (r.status === "rejected") {
          expect(String(r.reason)).not.toMatch(/deadlock/i);
        }
      }
    }
  });

  it("refuses to reopen a withdrawn enrollment into a batch that has since filled", async () => {
    const batchId = await makeCapBatch(1);
    const first = await makeEnrollment();
    await assign(first, batchId);
    await setEnrollmentStatus(
      handle.db,
      owner,
      first,
      "withdrawn",
      "paused for a term",
    );
    const second = await makeEnrollment();
    await assign(second, batchId);
    await expect(
      setEnrollmentStatus(handle.db, owner, first, "active", "came back"),
    ).rejects.toThrow(BatchFullError);
  });
});
