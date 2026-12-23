import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { randomBytes } from "node:crypto";
import { roleNames, setUpRoles } from "../../scripts/db-roles";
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
  setBranchScopeUnchecked,
} from "@/modules/identity-access/membership-store";
import type { AccessContext } from "@/modules/identity-access/policy";
import { ensureRoleTemplates } from "@/modules/identity-access/role-sync";
import { setFeatureFlag } from "@/modules/operations/feature-flags";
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
import { createSyllabusUnit } from "@/modules/timetable";
import { templateClause } from "./template-db";

/**
 * Shared set-up for the education integration tests (Phases 59 to 61): a throwaway database with every migration;
 * institutes alpha and beta with an owner each; in alpha a North and a South branch, School at both, Class 5 North
 * with sections A and B, Mathematics and Science, a syllabus unit “Fractions”, one student in 5A (“Aarav Kumarswamy”);
 * a principal, a North-only coordinator, an accountant; teacher A (maths in 5A), teacher B (maths in 5B), teacher C
 * (no classes; a substitute later); published maths periods today for 5A (A) and 5B (B). The education switches are
 * off; tests turn on what they need.
 */
export type EducationWorld = {
  handle: DbHandle;
  /** The test database, as the superuser (for tests that connect as another role). */
  url: string;
  /** As the superuser, for test shortcuts the app's role may not take (switching a trigger off to back-date a row). */
  asOwner: <T = Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ) => Promise<T[]>;
  ids: Record<string, string>;
  ctx: {
    owner: AccessContext;
    ownerBeta: AccessContext;
    principal: AccessContext;
    coordinator: AccessContext;
    coordinatorSouth: AccessContext;
    accountant: AccessContext;
    teacherA: AccessContext;
    teacherB: AccessContext;
    teacherC: AccessContext;
  };
  today: string;
  sql: <T = Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ) => Promise<T[]>;
  enable: (
    ...keys: Parameters<typeof setFeatureFlag>[2]["key"][]
  ) => Promise<void>;
  close: () => Promise<void>;
};

const script = { userId: null, source: "script" as const };

export async function educationWorld(label: string): Promise<EducationWorld> {
  const adminUrl = process.env.DATABASE_URL;
  if (!adminUrl)
    throw new Error("DATABASE_URL is required for integration tests");
  const dbName = `institute_os_${label}_${process.pid}_${Date.now()}`;
  const url = new URL(adminUrl);
  url.pathname = `/${dbName}`;
  const testUrl = url.toString();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${dbName}"${templateClause()}`);
  await admin.end();
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    env: {
      ...process.env,
      DATABASE_URL: testUrl,
      APP_ENV: "test",
      NODE_ENV: "test",
    } as NodeJS.ProcessEnv,
    stdio: "ignore",
  });
  // INTEGRATION_DB_ROLE=app: the tests run as the restricted app role (ADR-0083, ADR-0085), not the superuser.
  const asApp = process.env.INTEGRATION_DB_ROLE === "app";
  const roles = roleNames(`w${randomBytes(4).toString("hex")}_`);
  let handleUrl = testUrl;
  if (asApp) {
    const password = randomBytes(18).toString("base64url");
    await setUpRoles(testUrl, roles, {
      app: password,
      migrator: randomBytes(18).toString("base64url"),
      backup: randomBytes(18).toString("base64url"),
    });
    const appUrl = new URL(testUrl);
    appUrl.username = roles.app;
    appUrl.password = password;
    handleUrl = appUrl.toString();
  }
  const handle = createDb(handleUrl, { max: 6 });
  const ownerHandle = asApp ? createDb(testUrl, { max: 1 }) : handle;
  const sql = async <T = Record<string, unknown>>(
    text: string,
    params: unknown[] = [],
  ) => (await handle.pool.query(text, params)).rows as T[];
  const db = handle.db;
  const ids: Record<string, string> = {};

  const makeUser = async (email: string) =>
    (
      await sql<{ id: string }>(
        "insert into users (name, email) values ($1, $2) returning id",
        [email.split("@")[0], email],
      )
    )[0]!.id;
  const makeTenant = async (slug: string) => {
    const [row] = await sql<{ id: string }>(
      "insert into tenants (slug, name) values ($1, $2) returning id",
      [slug, `Institute ${slug}`],
    );
    await sql("insert into tenant_settings (tenant_id) values ($1)", [row!.id]);
    await ensureRoleTemplates(db, row!.id);
    return row!.id;
  };
  const contextOf = async (userId: string, tenantId: string) => {
    const result = await resolveAccess(db, { userId, tenantId });
    if (!result.ok) throw new Error(`expected access, got ${result.reason}`);
    return result.context;
  };
  const member = async (email: string, roleKey: string) => {
    const userId = await makeUser(email);
    await grantMembershipUnchecked(
      db,
      { tenantId: ids.alpha!, userId },
      script,
    );
    await assignRoleUnchecked(
      db,
      { tenantId: ids.alpha!, userId, roleKey },
      script,
    );
    return userId;
  };

  ids.alpha = await makeTenant("alpha");
  ids.beta = await makeTenant("beta");
  const ownerId = await makeUser("owner@example.in");
  const ownerBetaId = await makeUser("owner-beta@example.in");
  await bootstrapOwnerUnchecked(
    db,
    { tenantId: ids.alpha, userId: ownerId },
    script,
  );
  await bootstrapOwnerUnchecked(
    db,
    { tenantId: ids.beta, userId: ownerBetaId },
    script,
  );
  const owner = await contextOf(ownerId, ids.alpha);
  const ownerBeta = await contextOf(ownerBetaId, ids.beta);
  const today = await institutionToday(db, ids.alpha);

  ids.north = (
    await createBranch(db, owner, { code: "north", name: "North" })
  ).id;
  ids.south = (
    await createBranch(db, owner, { code: "south", name: "South" })
  ).id;
  ids.school = (
    await createProgram(db, owner, {
      code: "school",
      name: "School",
      academicModel: "school",
    })
  ).id;
  ids.pNorth = (
    await offerProgramAtBranch(db, owner, {
      branchId: ids.north,
      programId: ids.school,
    })
  ).id;
  ids.pSouth = (
    await offerProgramAtBranch(db, owner, {
      branchId: ids.south,
      programId: ids.school,
    })
  ).id;
  ids.year = (
    await createAcademicYear(db, owner, {
      name: "Current year",
      startsOn: shiftDay(today, -100),
      endsOn: shiftDay(today, 200),
    })
  ).id;
  ids.class5 = (
    await createSchoolClass(db, owner, {
      branchProgramId: ids.pNorth,
      name: "Class 5",
    })
  ).id;
  for (const [key, name] of [
    ["sec5A", "A"],
    ["sec5B", "B"],
  ] as const)
    ids[key] = (
      await createSchoolSection(db, owner, {
        classId: ids.class5,
        academicYearId: ids.year,
        name,
      })
    ).id;
  ids.maths = (
    await createSubject(db, owner, {
      branchProgramId: ids.pNorth,
      name: "Mathematics",
    })
  ).id;
  ids.science = (
    await createSubject(db, owner, {
      branchProgramId: ids.pNorth,
      name: "Science",
    })
  ).id;

  const principal = await contextOf(
    await member("principal@example.in", "principal"),
    ids.alpha,
  );
  const coordinatorId = await member("coord@example.in", "branch_coordinator");
  await setBranchScopeUnchecked(
    db,
    { tenantId: ids.alpha, userId: coordinatorId, branchIds: [ids.north] },
    script,
  );
  const coordinatorSouthId = await member(
    "coord-south@example.in",
    "branch_coordinator",
  );
  await setBranchScopeUnchecked(
    db,
    { tenantId: ids.alpha, userId: coordinatorSouthId, branchIds: [ids.south] },
    script,
  );
  const accountant = await contextOf(
    await member("accounts@example.in", "accountant"),
    ids.alpha,
  );
  ids.fractions = (
    await createSyllabusUnit(db, principal, {
      subjectId: ids.maths,
      title: "Fractions",
    })
  ).id;
  ids.decimals = (
    await createSyllabusUnit(db, principal, {
      subjectId: ids.maths,
      title: "Decimals",
    })
  ).id;

  const teacher = async (
    key: string,
    email: string,
    name: string,
    assignments: { sectionId: string; subjectId: string }[],
  ) => {
    const context = await contextOf(await member(email, "teacher"), ids.alpha!);
    const { id } = await createStaff(db, owner, {
      fullName: name,
      homeBranchId: ids.north!,
      employmentStatus: "active",
    });
    ids[key] = id;
    await linkStaffAccount(db, owner, id, context.membershipId);
    await assignStaffToBranchProgram(db, owner, {
      staffId: id,
      branchProgramId: ids.pNorth!,
      startsOn: shiftDay(today, -90),
    });
    for (const a of assignments)
      await assignTeacher(db, owner, {
        staffId: id,
        kind: "subject_teacher",
        ...a,
        startsOn: shiftDay(today, -60),
      });
    return context;
  };
  const teacherA = await teacher("staffA", "a@example.in", "Teacher A", [
    { sectionId: ids.sec5A, subjectId: ids.maths },
  ]);
  const teacherB = await teacher("staffB", "b@example.in", "Teacher B", [
    { sectionId: ids.sec5B, subjectId: ids.maths },
  ]);
  const teacherC = await teacher("staffC", "c@example.in", "Teacher C", []);

  // Today's published maths periods (5A by A, 5B by B).
  const weekday = (() => {
    const w = new Date(`${today}T00:00:00Z`).getUTCDay();
    return w === 0 ? 7 : w;
  })();
  for (const [key, section, staffKey, starts, ends] of [
    ["slot5A", ids.sec5A, "staffA", "09:00", "09:40"],
    ["slot5B", ids.sec5B, "staffB", "10:00", "10:40"],
  ] as const) {
    const [row] = await sql<{ id: string }>(
      `insert into timetable_slots (tenant_id, branch_program_id, branch_id, section_id, subject_id, staff_id, weekday,
         starts_at, ends_at, created_by_user_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
      [
        ids.alpha,
        ids.pNorth,
        ids.north,
        section,
        ids.maths,
        ids[staffKey],
        weekday,
        starts,
        ends,
        owner.userId,
      ],
    );
    ids[key] = row!.id;
  }
  await sql(
    "update timetable_slots set status = 'published', published_by_user_id = $1, published_at = now() where tenant_id = $2",
    [owner.userId, ids.alpha],
  );

  // One student in 5A, whose name must never reach the model.
  const { id: application } = await createApplication(db, owner, {
    applicantName: "Aarav Kumarswamy",
    dateOfBirth: "2015-06-30",
    guardianName: "Guardian Kumarswamy",
    guardianPhone: "90000 12345",
  });
  await confirmNewStudent(db, owner, application);
  await selectBranchProgram(db, owner, application, ids.pNorth);
  await submitApplication(db, owner, application);
  await approveApplication(db, owner, application);
  const { enrollmentId } = await activateApplication(db, owner, application);
  await placeEnrollmentInSection(db, owner, {
    enrollmentId,
    sectionId: ids.sec5A,
  });
  ids.enrollmentA = enrollmentId;

  return {
    handle,
    ids,
    ctx: {
      owner,
      ownerBeta,
      principal,
      coordinator: await contextOf(coordinatorId, ids.alpha),
      coordinatorSouth: await contextOf(coordinatorSouthId, ids.alpha),
      accountant,
      teacherA,
      teacherB,
      teacherC,
    },
    today,
    sql,
    url: testUrl,
    asOwner: async <T = Record<string, unknown>>(
      text: string,
      params: unknown[] = [],
    ) => (await ownerHandle.pool.query(text, params)).rows as T[],
    enable: async (...keys) => {
      for (const key of keys)
        await setFeatureFlag(db, owner, { key, enabled: true });
    },
    close: async () => {
      await handle.pool.end();
      if (ownerHandle !== handle) await ownerHandle.pool.end();
      const a = new Client({ connectionString: adminUrl });
      await a.connect();
      await a.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
      if (asApp)
        for (const role of Object.values(roles))
          await a.query(`DROP ROLE IF EXISTS "${role}"`);
      await a.end();
    },
  };
}
