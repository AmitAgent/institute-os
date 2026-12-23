import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import {
  CoachingNotFoundError,
  AssignmentEnrollmentNotFoundError,
  archiveBatch,
  archiveCourse,
  assignEnrollmentToBatch,
  createBatch,
  createCourse,
  endBatchAssignment,
  listAssignableBatches,
  listBatchRoster,
  moveEnrollmentBetweenBatches,
} from "@/modules/academics-coaching";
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
 * Phase 13B.3 tests on a real, throwaway PostgreSQL database: the two read services behind the assignment screens,
 * listAssignableBatches (what the student page offers) and listBatchRoster (who the batch page lists).
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_screens_${process.pid}_${Date.now()}`;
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

const makeBatch = async (capacity?: number, courseId?: string) =>
  (
    await createBatch(handle.db, owner, {
      courseId: courseId ?? (await makeCourse()),
      name: unique("Batch"),
      capacity,
      slots: [slot],
    })
  ).id;
const assign = (enrollmentId: string, batchId: string, ctx = owner) =>
  assignEnrollmentToBatch(handle.db, ctx, { enrollmentId, batchId });

describe("listAssignableBatches", () => {
  it("offers open batches of the enrollment's own branch and program, with seat counts", async () => {
    const course = await makeCourse();
    const free = await makeBatch(3, course);
    const full = await makeBatch(1, course);
    const open = await makeBatch(undefined, course);
    await assign(await makeEnrollment(), full);
    await assign(await makeEnrollment(), free);
    const enrollmentId = await makeEnrollment();
    const result = await listAssignableBatches(handle.db, owner, enrollmentId);
    const byId = new Map(result.map((row) => [row.id, row]));
    expect(byId.get(free)).toMatchObject({ capacity: 3, used: 1, free: 2 });
    expect(byId.get(full)).toMatchObject({ capacity: 1, used: 1, free: 0 });
    expect(byId.get(open)).toMatchObject({
      capacity: null,
      used: 0,
      free: null,
    });
  });

  it("leaves out batches the enrollment is already in, archived batches, archived courses and other branches", async () => {
    const course = await makeCourse();
    const joined = await makeBatch(undefined, course);
    const archived = await makeBatch(undefined, course);
    const keep = await makeBatch(undefined, course);
    const otherBranchBatch = await makeBatch(
      undefined,
      await makeCourse(ids.pSouthCoaching),
    );
    const archivedCourse = await makeCourse();
    const underArchivedCourse = await makeBatch(undefined, archivedCourse);
    await archiveCourse(handle.db, owner, archivedCourse);
    await archiveBatch(handle.db, owner, archived);
    const enrollmentId = await makeEnrollment();
    await assign(enrollmentId, joined);
    const offered = (
      await listAssignableBatches(handle.db, owner, enrollmentId)
    ).map((row) => row.id);
    expect(offered).toContain(keep);
    for (const hidden of [
      joined,
      archived,
      otherBranchBatch,
      underArchivedCourse,
    ]) {
      expect(offered).not.toContain(hidden);
    }
  });

  it("does not count a withdrawn enrollment's seat as used", async () => {
    const batchId = await makeBatch(2);
    const leaver = await makeEnrollment();
    await assign(leaver, batchId);
    await setEnrollmentStatus(
      handle.db,
      owner,
      leaver,
      "withdrawn",
      "paused for a term",
    );
    const row = (
      await listAssignableBatches(handle.db, owner, await makeEnrollment())
    ).find((item) => item.id === batchId);
    expect(row).toMatchObject({ used: 0, free: 2 });
  });

  it("offers nothing to a withdrawn enrollment", async () => {
    await makeBatch();
    const enrollmentId = await makeEnrollment();
    await setEnrollmentStatus(
      handle.db,
      owner,
      enrollmentId,
      "withdrawn",
      "paused for a term",
    );
    expect(await listAssignableBatches(handle.db, owner, enrollmentId)).toEqual(
      [],
    );
  });

  it("offers nothing for a school enrollment (no coaching batch shares its program)", async () => {
    await makeBatch();
    const schoolEnrollment = await makeEnrollment(ids.pNorthSchool, ids.north);
    expect(
      await listAssignableBatches(handle.db, owner, schoolEnrollment),
    ).toEqual([]);
  });

  it("gives the same not-found for another institute, a branch outside the scope and a bad id", async () => {
    const southEnrollment = await makeEnrollment(ids.pSouthCoaching, ids.south);
    const betaEnrollment = await makeEnrollment(
      ids.pBeta,
      ids.betaBranch,
      ids.beta,
      ownerBeta.userId,
    );
    for (const [ctx, id] of [
      [assistantNorth, southEnrollment],
      [owner, betaEnrollment],
      [owner, "not-a-uuid"],
      [owner, randomUUID()],
    ] as const) {
      await expect(listAssignableBatches(handle.db, ctx, id)).rejects.toThrow(
        AssignmentEnrollmentNotFoundError,
      );
    }
  });

  it("shows a branch-limited person the batches of their own branch only", async () => {
    const northBatch = await makeBatch();
    const enrollmentId = await makeEnrollment();
    const offered = (
      await listAssignableBatches(handle.db, assistantNorth, enrollmentId)
    ).map((row) => row.id);
    expect(offered).toContain(northBatch);
  });
});

describe("listBatchRoster", () => {
  it("lists the students in the batch now, by name, and not the ones who left or moved", async () => {
    const course = await makeCourse();
    const batchId = await makeBatch(undefined, course);
    const otherBatch = await makeBatch(undefined, course);
    const stays = await makeEnrollment();
    const removed = await makeEnrollment();
    const moved = await makeEnrollment();
    for (const id of [stays, removed, moved]) await assign(id, batchId);
    await endBatchAssignment(handle.db, owner, {
      enrollmentId: removed,
      batchId,
      reason: "added by mistake",
    });
    await moveEnrollmentBetweenBatches(handle.db, owner, {
      enrollmentId: moved,
      fromBatchId: batchId,
      toBatchId: otherBatch,
    });
    const roster = await listBatchRoster(handle.db, owner, batchId);
    expect(roster.map((row) => row.enrollmentId)).toEqual([stays]);
    expect(roster[0]).toMatchObject({ enrollmentStatus: "active" });
    const other = await listBatchRoster(handle.db, owner, otherBatch);
    expect(other.map((row) => row.enrollmentId)).toEqual([moved]);
  });

  it("sorts by student name", async () => {
    const batchId = await makeBatch();
    const enrollments = [
      await makeEnrollment(),
      await makeEnrollment(),
      await makeEnrollment(),
    ];
    for (const id of enrollments) await assign(id, batchId);
    const roster = await listBatchRoster(handle.db, owner, batchId);
    const names = roster.map((row) => row.studentName);
    expect(names).toEqual([...names].sort((x, y) => x.localeCompare(y)));
    expect(roster).toHaveLength(3);
  });

  it("still lists a withdrawn enrollment, marked so the screen can say it holds no seat", async () => {
    const batchId = await makeBatch();
    const enrollmentId = await makeEnrollment();
    await assign(enrollmentId, batchId);
    await setEnrollmentStatus(
      handle.db,
      owner,
      enrollmentId,
      "withdrawn",
      "paused for a term",
    );
    const roster = await listBatchRoster(handle.db, owner, batchId);
    expect(roster).toHaveLength(1);
    expect(roster[0]).toMatchObject({ enrollmentStatus: "withdrawn" });
  });

  it("gives the same not-found for another institute, a branch outside the scope and a bad id", async () => {
    const southBatch = await makeBatch(
      undefined,
      await makeCourse(ids.pSouthCoaching),
    );
    const [betaCourse] = [
      await createCourse(handle.db, ownerBeta, {
        branchProgramId: ids.pBeta,
        name: unique("Beta course"),
      }),
    ];
    const betaBatch = (
      await createBatch(handle.db, ownerBeta, {
        courseId: betaCourse.id,
        name: unique("Beta batch"),
        slots: [slot],
      })
    ).id;
    for (const [ctx, id] of [
      [assistantNorth, southBatch],
      [owner, betaBatch],
      [owner, "not-a-uuid"],
      [owner, randomUUID()],
    ] as const) {
      await expect(listBatchRoster(handle.db, ctx, id)).rejects.toThrow(
        CoachingNotFoundError,
      );
    }
  });

  it("lets a branch-limited person see the roster of their own branch", async () => {
    const batchId = await makeBatch();
    const enrollmentId = await makeEnrollment();
    await assign(enrollmentId, batchId);
    const roster = await listBatchRoster(handle.db, assistantNorth, batchId);
    expect(roster.map((row) => row.enrollmentId)).toEqual([enrollmentId]);
  });
});
