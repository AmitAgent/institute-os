import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
import {
  AcademicsNotFoundError,
  ParentArchivedError,
  PromotionTargetError,
  archiveSchoolSection,
  createAcademicYear,
  createSchoolClass,
  createSchoolSection,
  getPromotionOptions,
  listPlacementsForEnrollment,
  listSectionRoster,
  placeEnrollmentInSection,
  previewPromotion,
  promoteSection,
  removeEnrollmentPlacement,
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
import { setEnrollmentStatus } from "@/modules/students/enrollments";
import { EnrollmentNotFoundError } from "@/modules/students/errors";
import { templateClause } from "./template-db";

/** Promoting a section on a real, throwaway PostgreSQL database (ADR-0088). */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_promote_${process.pid}_${Date.now()}`;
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
let principal: AccessContext; // academics.manage but NOT enrollments.manage
let assistant: AccessContext; // enrollments.manage + academics.read, all branches
let assistantNorth: AccessContext; // the same, limited to the north branch
let teacher: AccessContext; // academics.read + students.read only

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
const count = async (table: string, where = "true", params: unknown[] = []) =>
  Number(
    (
      await sql<{ n: string }>(
        `select count(*) as n from ${table} where ${where}`,
        params,
      )
    )[0]!.n,
  );
let counter = 0;
const unique = (base: string) => `${base} ${++counter}`;
let yearCounter = 2050;
/** A year disjoint from every other one the tests make (two active years may not overlap). */
async function makeYear(ctx = owner) {
  const y = yearCounter;
  yearCounter += 2;
  return (
    await createAcademicYear(handle.db, ctx, {
      name: unique("Year"),
      startsOn: `${y}-04-01`,
      endsOn: `${y + 1}-03-31`,
    })
  ).id;
}
async function makeClass(pair = ids.pNorthSchool, ctx = owner) {
  return (
    await createSchoolClass(handle.db, ctx, {
      branchProgramId: pair,
      name: unique("Class"),
    })
  ).id;
}
async function makeSection(
  classId: string,
  yearId: string,
  name = "A",
  ctx = owner,
) {
  return (
    await createSchoolSection(handle.db, ctx, {
      classId,
      academicYearId: yearId,
      name,
    })
  ).id;
}
async function makeEnrollment(
  pair = ids.pNorthSchool,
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
  return { studentId: student!.id, enrollmentId: row!.id };
}
/** The placements in force, oldest year first. */
const openRows = (enrollmentId: string) =>
  sql<{ section_id: string; academic_year_id: string }>(
    `select p.section_id, p.academic_year_id from enrollment_placements p
       join academic_years y on y.id = p.academic_year_id
      where p.enrollment_id = $1 and p.ended_at is null order by y.starts_on`,
    [enrollmentId],
  );
const rowsOf = (enrollmentId: string) =>
  count("enrollment_placements", "enrollment_id = $1", [enrollmentId]);

/**
 * Two classes in a fresh branch and program, so no other test's class is "next": sections A and B this year and next
 * year, with `students` active students in this year's section A of the first class.
 */
async function school(students = 3) {
  const branchId = (
    await createBranch(handle.db, owner, {
      code: `b${++counter}`,
      name: unique("Branch"),
    })
  ).id;
  const pair = (
    await offerProgramAtBranch(handle.db, owner, {
      branchId,
      programId: ids.school!,
    })
  ).id;
  const thisYear = await makeYear();
  const nextYear = await makeYear();
  const from = await makeClass(pair);
  const to = await makeClass(pair);
  const source = await makeSection(from, thisYear, "A");
  const target = await makeSection(to, nextYear, "A");
  const targetB = await makeSection(to, nextYear, "B");
  const pupils: string[] = [];
  for (let i = 0; i < students; i++) {
    const { enrollmentId } = await makeEnrollment(pair, branchId);
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId,
      sectionId: source,
    });
    pupils.push(enrollmentId);
  }
  return {
    branchId,
    pair,
    thisYear,
    nextYear,
    from,
    to,
    source,
    target,
    targetB,
    pupils,
  };
}
const promote = (
  s: { source: string; target: string },
  enrollmentIds: string[],
  who = owner,
) =>
  promoteSection(handle.db, who, {
    sectionId: s.source,
    targetSectionId: s.target,
    enrollmentIds,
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
  const assistantNorthId = await member(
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
    { tenantId: ids.alpha, userId: assistantNorthId, branchIds: [ids.north] },
    script,
  );
  principal = await contextOf(principalId, ids.alpha);
  assistant = await contextOf(assistantId, ids.alpha);
  assistantNorth = await contextOf(assistantNorthId, ids.alpha);
  teacher = await contextOf(teacherId, ids.alpha);
});

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("promoting", () => {
  it("places ticked students in the next class, ends the old place, keeps history and audits", async () => {
    const s = await school();
    const input = {
      sectionId: s.source,
      targetSectionId: s.target,
      enrollmentIds: s.pupils,
    };
    const preview = await previewPromotion(handle.db, assistant, input);
    expect(preview.source.id).toBe(s.source);
    expect(preview.target.id).toBe(s.target);
    expect(preview.target.className).not.toBe(preview.source.className);
    expect(preview.promote).toHaveLength(3);
    expect(preview.unticked).toHaveLength(0);
    // A preview changes nothing.
    expect(await listSectionRoster(handle.db, owner, s.source)).toHaveLength(3);

    expect(await promote(s, s.pupils, assistant)).toEqual({
      promoted: 3,
      alreadyPlaced: 0,
      skipped: 0,
    });
    for (const id of s.pupils) {
      expect(await openRows(id)).toEqual([
        { section_id: s.target, academic_year_id: s.nextYear },
      ]);
      const history = await listPlacementsForEnrollment(handle.db, owner, id);
      expect(history).toHaveLength(2);
      expect(history.find((h) => h.sectionId === s.source)).toMatchObject({
        current: false,
        endedReason: "Promoted",
      });
    }
    expect(await listSectionRoster(handle.db, owner, s.source)).toEqual([]);
    expect(await listSectionRoster(handle.db, owner, s.target)).toHaveLength(3);
    const audits = await sql<{
      actor_user_id: string;
      previous_values: Record<string, string>;
      new_values: Record<string, string>;
    }>(
      "select actor_user_id, previous_values, new_values from audit_logs where action = 'enrollment_placement.promoted' and new_values->>'sectionId' = $1",
      [s.target],
    );
    expect(audits).toHaveLength(3);
    for (const a of audits) {
      expect(a.actor_user_id).toBe(assistant.userId);
      expect(a.previous_values.sectionId).toBe(s.source);
      expect(JSON.stringify(a)).not.toContain("Pupil");
    }
    const [summary] = await sql<{ new_values: unknown }>(
      "select new_values from audit_logs where action = 'school_section.promoted' and resource_id = $1",
      [s.source],
    );
    expect(summary!.new_values).toEqual({
      targetSectionId: s.target,
      promoted: 3,
      alreadyPlaced: 0,
      skipped: 0,
    });
  });

  it("changes nothing for an unticked student", async () => {
    const s = await school();
    const [stays, ...go] = s.pupils as [string, ...string[]];
    const preview = await previewPromotion(handle.db, owner, {
      sectionId: s.source,
      targetSectionId: s.target,
      enrollmentIds: go,
    });
    expect(preview.unticked.map((x) => x.enrollmentId)).toEqual([stays]);
    expect((await promote(s, go)).promoted).toBe(2);
    expect(await openRows(stays)).toEqual([
      { section_id: s.source, academic_year_id: s.thisYear },
    ]);
    expect(await rowsOf(stays)).toBe(1);
  });

  it("a second run, even after a move within the new year, duplicates and changes nothing", async () => {
    const s = await school();
    await promote(s, s.pupils);
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId: s.pupils[0]!,
      sectionId: s.targetB,
    });
    const audits = await count("audit_logs");
    expect(await promote(s, s.pupils)).toEqual({
      promoted: 0,
      alreadyPlaced: 3,
      skipped: 0,
    });
    expect((await openRows(s.pupils[0]!))[0]!.section_id).toBe(s.targetB);
    expect(await rowsOf(s.pupils[1]!)).toBe(2);
    expect(await count("audit_logs")).toBe(audits);
  });

  it("a double click places everyone exactly once", async () => {
    const s = await school(5);
    const results = await Promise.all([
      promote(s, s.pupils),
      promote(s, [...s.pupils].reverse()),
    ]);
    expect(results.map((r) => r.promoted).sort()).toEqual([0, 5]);
    for (const id of s.pupils) expect(await rowsOf(id)).toBe(2);
  });

  it("keeps a place the student already has in the target year and only ends the old one", async () => {
    const s = await school(2);
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId: s.pupils[0]!,
      sectionId: s.targetB,
    });
    const preview = await previewPromotion(handle.db, owner, {
      sectionId: s.source,
      targetSectionId: s.target,
      enrollmentIds: s.pupils,
    });
    expect(preview.alreadyPlaced.map((x) => x.enrollmentId)).toEqual([
      s.pupils[0],
    ]);
    expect(await promote(s, s.pupils)).toEqual({
      promoted: 1,
      alreadyPlaced: 1,
      skipped: 0,
    });
    expect(await openRows(s.pupils[0]!)).toEqual([
      { section_id: s.targetB, academic_year_id: s.nextYear },
    ]);
  });
});

describe("partial failure", () => {
  it("an unexpected error half way leaves every student where they were", async () => {
    const s = await school();
    const last = [...s.pupils].sort().at(-1)!;
    await sql(
      `create function promotion_test_fail() returns trigger language plpgsql as $f$
       begin if new.enrollment_id = '${last}' then raise exception 'test failure'; end if; return new; end $f$`,
    );
    await sql(
      "create trigger promotion_test_fail before insert on enrollment_placements for each row execute function promotion_test_fail()",
    );
    try {
      const audits = await count("audit_logs");
      await expect(promote(s, s.pupils)).rejects.toThrow();
      for (const id of s.pupils) {
        expect(await rowsOf(id)).toBe(1);
        expect((await openRows(id))[0]!.section_id).toBe(s.source);
      }
      expect(await count("audit_logs")).toBe(audits);
    } finally {
      await sql("drop trigger promotion_test_fail on enrollment_placements");
      await sql("drop function promotion_test_fail()");
    }
    // Nothing is left half done: the same run then works.
    expect((await promote(s, s.pupils)).promoted).toBe(3);
  });

  it("skips and counts a student withdrawn after the preview, and promotes the rest", async () => {
    const s = await school();
    await setEnrollmentStatus(
      handle.db,
      owner,
      s.pupils[0]!,
      "withdrawn",
      "Left the school",
    );
    expect(await promote(s, s.pupils)).toEqual({
      promoted: 2,
      alreadyPlaced: 0,
      skipped: 1,
    });
    expect(await rowsOf(s.pupils[0]!)).toBe(1);
  });
});

describe("who and where", () => {
  it("needs enrollments.manage, academics.read and students.read", async () => {
    const s = await school(1);
    const input = {
      sectionId: s.source,
      targetSectionId: s.target,
      enrollmentIds: s.pupils,
    };
    const without = (key: string): AccessContext => ({
      ...owner,
      permissions: new Set(
        [...owner.permissions].filter((k) => k !== key),
      ) as AccessContext["permissions"],
    });
    for (const who of [
      principal,
      teacher,
      without("enrollments.manage"),
      without("academics.read"),
      without("students.read"),
    ]) {
      await expect(
        promoteSection(handle.db, who, input),
      ).rejects.toBeInstanceOf(AccessDeniedError);
      await expect(
        previewPromotion(handle.db, who, input),
      ).rejects.toBeInstanceOf(AccessDeniedError);
      await expect(
        getPromotionOptions(handle.db, who, s.source),
      ).rejects.toBeInstanceOf(AccessDeniedError);
    }
    expect(await rowsOf(s.pupils[0]!)).toBe(1);
  });

  it("another institute, and a branch outside the person's own, learn and change nothing", async () => {
    const s = await school(1);
    for (const who of [ownerBeta, assistantNorth]) {
      expect(await getPromotionOptions(handle.db, who, s.source)).toBeNull();
      await expect(promote(s, s.pupils, who)).rejects.toBeInstanceOf(
        AcademicsNotFoundError,
      );
    }
    expect(await rowsOf(s.pupils[0]!)).toBe(1);
  });

  it("refuses a target or a student of another branch or institute", async () => {
    const s = await school(1);
    const other = await school(1);
    await expect(
      promote({ source: s.source, target: other.target }, s.pupils),
    ).rejects.toBeInstanceOf(PromotionTargetError);
    const betaYear = await makeYear(ownerBeta);
    const betaClass = await makeClass(ids.pBeta, ownerBeta);
    const betaSection = await makeSection(betaClass, betaYear, "A", ownerBeta);
    await expect(
      promote({ source: s.source, target: betaSection }, s.pupils),
    ).rejects.toBeInstanceOf(AcademicsNotFoundError);
    const beta = await makeEnrollment(
      ids.pBeta,
      ids.betaBranch,
      ids.beta,
      ownerBeta.userId,
    );
    for (const stranger of [other.pupils[0]!, beta.enrollmentId]) {
      await expect(promote(s, [...s.pupils, stranger])).rejects.toBeInstanceOf(
        EnrollmentNotFoundError,
      );
    }
    expect(await rowsOf(s.pupils[0]!)).toBe(1);
    expect(await rowsOf(other.pupils[0]!)).toBe(1);
  });

  it("refuses the same class, an earlier year and an archived section", async () => {
    const s = await school(1);
    const sameClass = await makeSection(s.from, s.nextYear, "A");
    const sameYear = await makeSection(s.to, s.thisYear, "A");
    for (const target of [sameClass, sameYear, s.source]) {
      await expect(
        promote({ source: s.source, target }, s.pupils),
      ).rejects.toBeInstanceOf(PromotionTargetError);
    }
    await archiveSchoolSection(handle.db, owner, s.target);
    await expect(promote(s, s.pupils)).rejects.toBeInstanceOf(
      ParentArchivedError,
    );
    const options = await getPromotionOptions(handle.db, owner, s.source);
    expect(options!.targets.map((t) => t.id)).toEqual([s.targetB]);
    expect(await rowsOf(s.pupils[0]!)).toBe(1);
  });
});

describe("the next class", () => {
  it("follows the class order Nursery, LKG, UKG, Class 1, and the highest class has none", async () => {
    const pair = ids.pSouthSchool!;
    const thisYear = await makeYear();
    const nextYear = await makeYear();
    // Added out of order, so only the order number decides, never the name or when it was added.
    const order = { "Class 1": 4, UKG: 3, Nursery: 1, LKG: 2 };
    const source: Record<string, string> = {};
    const target: Record<string, string> = {};
    for (const [name, sortOrder] of Object.entries(order)) {
      const { id } = await createSchoolClass(handle.db, owner, {
        branchProgramId: pair,
        name,
        sortOrder,
      });
      source[name] = await makeSection(id, thisYear, "A");
      target[name] = await makeSection(id, nextYear, "A");
    }
    for (const [name, next] of [
      ["Nursery", "LKG"],
      ["LKG", "UKG"],
      ["UKG", "Class 1"],
    ] as const) {
      const options = await getPromotionOptions(
        handle.db,
        owner,
        source[name]!,
      );
      expect(options!.nextClassNames).toEqual([next]);
      expect(options!.targets.map((t) => t.id)).toEqual([target[next]]);
      const { enrollmentId } = await makeEnrollment(pair, ids.south);
      await placeEnrollmentInSection(handle.db, owner, {
        enrollmentId,
        sectionId: source[name]!,
      });
      expect(
        (
          await promote({ source: source[name]!, target: target[next]! }, [
            enrollmentId,
          ])
        ).promoted,
      ).toBe(1);
    }
    // Skipping a class is refused.
    const { enrollmentId } = await makeEnrollment(pair, ids.south);
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId,
      sectionId: source.Nursery!,
    });
    await expect(
      promote({ source: source.Nursery!, target: target.UKG! }, [enrollmentId]),
    ).rejects.toBeInstanceOf(PromotionTargetError);
    const top = await getPromotionOptions(handle.db, owner, source["Class 1"]!);
    expect(top).toMatchObject({ nextClassNames: [], targets: [] });
  });
});

describe("undoing a wrong promotion", () => {
  it("place back in the old section and remove from the new year; it can then be promoted again", async () => {
    const s = await school(1);
    const [id] = s.pupils as [string];
    await promote(s, [id]);
    await placeEnrollmentInSection(handle.db, owner, {
      enrollmentId: id,
      sectionId: s.source,
      reason: "Promoted by mistake",
    });
    await removeEnrollmentPlacement(handle.db, owner, {
      enrollmentId: id,
      academicYearId: s.nextYear,
      reason: "Promoted by mistake",
    });
    expect(await openRows(id)).toEqual([
      { section_id: s.source, academic_year_id: s.thisYear },
    ]);
    expect((await promote(s, [id])).promoted).toBe(1);
    expect(await openRows(id)).toEqual([
      { section_id: s.target, academic_year_id: s.nextYear },
    ]);
  });
});
