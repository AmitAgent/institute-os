import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { ZodError } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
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
import { createBranch } from "@/modules/organisation";
import {
  guardianMayAccess,
  linkGrantsAccess,
  listStudentsGuardianMayAccess,
} from "@/modules/students/access";
import {
  DuplicateGuardianError,
  DuplicateLinkError,
  GuardianNotFoundError,
  LastGuardianError,
  LinkNotFoundError,
  StudentNotFoundError,
} from "@/modules/students/errors";
import {
  createGuardian,
  getGuardian,
  listGuardians,
  updateGuardian,
} from "@/modules/students/guardians";
import {
  linkGuardian,
  listLinksForGuardian,
  listLinksForStudent,
  revokeLink,
  updateLinkDetails,
  verifyLink,
} from "@/modules/students/links";
import {
  createStudent,
  getStudent,
  listStudents,
  updateStudent,
} from "@/modules/students/students";
import { templateClause } from "./template-db";

/**
 * Phase 10 acceptance tests on a real, throwaway PostgreSQL database: student and guardian identity, verified
 * links, and the rule that parent access comes from a verified, unrevoked relationship and never from a phone number.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");

const testDbName = `institute_os_stu_${process.pid}_${Date.now()}`;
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
let principal: AccessContext;
let teacher: AccessContext;
let assistant: AccessContext;
let assistantNorth: AccessContext;
let accountant: AccessContext;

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
async function contextOf(
  userId: string,
  tenantId: string,
): Promise<AccessContext> {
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
const newStudent = (over: Record<string, unknown> = {}) =>
  createStudent(handle.db, owner, {
    fullName: `Student ${++counter}`,
    dateOfBirth: "2014-06-30",
    ...over,
  });
const newGuardian = (over: Record<string, unknown> = {}, ctx = owner) =>
  createGuardian(handle.db, ctx, {
    fullName: `Guardian ${++counter}`,
    phone: "90000 12345",
    ...over,
  });
const details = (over: Record<string, unknown> = {}) => ({
  relationshipType: "mother" as const,
  isPrimaryContact: true,
  mayReceiveMessages: false,
  permittedAccess: ["attendance", "fees"] as ("attendance" | "fees")[],
  ...over,
});
const link = async (
  studentId: string,
  guardianId: string,
  over: Record<string, unknown> = {},
) =>
  (
    await linkGuardian(handle.db, owner, {
      studentId,
      guardianId,
      details: details(over),
    })
  ).id;

beforeAll(async () => {
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${testDbName}"${templateClause()}`);
  await admin.end();
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    env: testEnv,
    stdio: "ignore",
  });
  handle = createDb(testUrl, { max: 4 });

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
  const teacherId = await member(ids.alpha, "teacher@example.in", "teacher");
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
  const accountantId = await member(
    ids.alpha,
    "accountant@example.in",
    "accountant",
  );

  owner = await contextOf(ownerAlpha, ids.alpha);
  ownerBeta = await contextOf(ownerBetaId, ids.beta);
  const north = (
    await createBranch(handle.db, owner, { code: "north", name: "North" })
  ).id;
  await setBranchScopeUnchecked(
    handle.db,
    { tenantId: ids.alpha, userId: assistantNorthId, branchIds: [north] },
    script,
  );
  principal = await contextOf(principalId, ids.alpha);
  teacher = await contextOf(teacherId, ids.alpha);
  assistant = await contextOf(assistantId, ids.alpha);
  assistantNorth = await contextOf(assistantNorthId, ids.alpha);
  accountant = await contextOf(accountantId, ids.alpha);
});

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("student records", () => {
  it("stores a student as a person with only a name, and optionally a date of birth and a gender", async () => {
    const { id } = await createStudent(handle.db, owner, {
      fullName: "  Asha Kumari ",
      dateOfBirth: "2012-03-09",
    });
    const student = await getStudent(handle.db, owner, id);
    expect(student.fullName).toBe("Asha Kumari");
    expect(student.dateOfBirth).toBe("2012-03-09");
    const columns = (
      await sql<{ column_name: string }>(
        "select column_name from information_schema.columns where table_name = 'students'",
      )
    ).map((row) => row.column_name);
    expect(columns.sort()).toEqual(
      [
        "admission_number",
        "created_at",
        "date_of_birth",
        "full_name",
        // Phase 104, optional (ADR-0104).
        "gender",
        "id",
        // Phase 47: the student's own sign-in, null until invited (ADR-0055).
        "membership_id",
        "tenant_id",
        "updated_at",
      ].sort(),
    );
    const { id: noDob } = await newStudent({ dateOfBirth: "" });
    expect((await getStudent(handle.db, owner, noDob)).dateOfBirth).toBeNull();
  });

  it("refuses a missing name and an impossible, future or too-old date of birth", async () => {
    await expect(
      createStudent(handle.db, owner, { fullName: "  ", dateOfBirth: "" }),
    ).rejects.toBeInstanceOf(ZodError);
    for (const bad of [
      "2014-02-30",
      "30-06-2014",
      "1980-01-01",
      "2099-01-01",
      "yesterday",
    ]) {
      await expect(
        createStudent(handle.db, owner, {
          fullName: "Valid Name",
          dateOfBirth: bad,
        }),
      ).rejects.toBeInstanceOf(ZodError);
    }
  });

  it("allows two students with the same name and date of birth (no identity key from them)", async () => {
    const a = await createStudent(handle.db, owner, {
      fullName: "Twin Name",
      dateOfBirth: "2013-01-01",
    });
    const b = await createStudent(handle.db, owner, {
      fullName: "Twin Name",
      dateOfBirth: "2013-01-01",
    });
    expect(a.id).not.toBe(b.id);
  });

  it("audits creation and edits with ids and field names only", async () => {
    const { id } = await createStudent(handle.db, owner, {
      fullName: "Audit Child",
      dateOfBirth: "2011-05-05",
    });
    expect(
      await updateStudent(handle.db, owner, id, {
        fullName: "Audit Child",
        dateOfBirth: "2011-05-05",
      }),
    ).toEqual({ changed: false });
    expect(
      await updateStudent(handle.db, owner, id, {
        fullName: "Audit Child Renamed",
        dateOfBirth: "2011-05-05",
      }),
    ).toEqual({ changed: true });
    const rows = await sql<{
      action: string;
      new_values: unknown;
      actor_user_id: string;
    }>(
      "select action, new_values, actor_user_id from audit_logs where resource_id = $1",
      [id],
    );
    expect(rows.map((r) => r.action).sort()).toEqual([
      "student.created",
      "student.updated",
    ]);
    expect(
      rows.find((r) => r.action === "student.updated")!.new_values,
    ).toEqual({ changedFields: ["fullName"] });
    expect(rows.every((r) => r.actor_user_id === owner.userId)).toBe(true);
  });

  it("lets a teacher read students but not create or change them", async () => {
    const { id } = await newStudent();
    expect((await getStudent(handle.db, teacher, id)).id).toBe(id);
    expect(
      (await listStudents(handle.db, teacher)).items.length,
    ).toBeGreaterThan(0);
    await expect(
      createStudent(handle.db, teacher, { fullName: "Nope Child" }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      updateStudent(handle.db, teacher, id, { fullName: "Changed" }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("shows nothing to, and refuses, a person limited to particular branches (no branch until enrollment)", async () => {
    const { id } = await newStudent();
    expect((await listStudents(handle.db, assistantNorth)).items).toEqual([]);
    await expect(
      getStudent(handle.db, assistantNorth, id),
    ).rejects.toBeInstanceOf(StudentNotFoundError);
    await expect(
      createStudent(handle.db, assistantNorth, { fullName: "Limited Child" }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      updateStudent(handle.db, assistantNorth, id, { fullName: "Changed" }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("keeps institutes apart: another institute's student is simply not found", async () => {
    const { id } = await createStudent(handle.db, ownerBeta, {
      fullName: "Beta Pupil",
    });
    await expect(getStudent(handle.db, owner, id)).rejects.toBeInstanceOf(
      StudentNotFoundError,
    );
    await expect(
      updateStudent(handle.db, owner, id, { fullName: "Hijack" }),
    ).rejects.toBeInstanceOf(StudentNotFoundError);
    expect(
      (await listStudents(handle.db, owner, { search: "Beta Pupil" })).items,
    ).toEqual([]);
    expect(
      (await listStudents(handle.db, ownerBeta, { search: "Beta Pupil" }))
        .items,
    ).toHaveLength(1);
    await expect(
      getStudent(handle.db, owner, "not-an-id"),
    ).rejects.toBeInstanceOf(StudentNotFoundError);
  });

  it("searches by part of a name and treats % and _ literally", async () => {
    await createStudent(handle.db, owner, { fullName: "Zorro Findme" });
    await createStudent(handle.db, owner, { fullName: "Zeta 100% Sure" });
    expect(
      (await listStudents(handle.db, owner, { search: "findme" })).items.map(
        (s) => s.fullName,
      ),
    ).toEqual(["Zorro Findme"]);
    expect(
      (await listStudents(handle.db, owner, { search: "100%" })).items.map(
        (s) => s.fullName,
      ),
    ).toEqual(["Zeta 100% Sure"]);
    expect(
      (await listStudents(handle.db, owner, { search: "%" })).items.map(
        (s) => s.fullName,
      ),
    ).toEqual(["Zeta 100% Sure"]);
  });
});

describe("guardian records", () => {
  it("refuses the same guardian twice: same name and phone, however they are typed", async () => {
    const first = await newGuardian({
      fullName: "Twice Entered Guardian",
      phone: "98765 11111",
    });
    for (const [name, phone] of [
      ["Twice Entered Guardian", "98765 11111"],
      ["  twice   ENTERED guardian ", "9876511111"],
      ["Twice Entered Guardian", "+91 98765-11111"],
    ] as const) {
      await expect(
        newGuardian({ fullName: name, phone }),
      ).rejects.toBeInstanceOf(DuplicateGuardianError);
    }
    // Nothing was created by the refused attempts.
    expect(
      await count("guardians", "full_name ilike '%twice%entered%guardian%'"),
    ).toBe(1);
    // Adding them from a student's page is refused the same way, and links nothing.
    const s = (await newStudent()).id;
    const linksBefore = await count("student_guardians");
    await expect(
      createGuardian(
        handle.db,
        owner,
        { fullName: "Twice Entered Guardian", phone: "98765 11111" },
        { studentId: s, details: details() },
      ),
    ).rejects.toBeInstanceOf(DuplicateGuardianError);
    expect(await count("student_guardians")).toBe(linksBefore);
    // A different name on the same phone, or the same name on a different phone, is still allowed.
    await newGuardian({
      fullName: "Someone Else Entirely",
      phone: "98765 11111",
    });
    await newGuardian({
      fullName: "Twice Entered Guardian",
      phone: "98765 22222",
    });
    // The existing record can still be linked to a student.
    await expect(link(s, first.id)).resolves.toEqual(expect.any(String));
  });

  it("lets two guardians share a phone number without any link or merge", async () => {
    const before = await count("student_guardians");
    const a = await newGuardian({
      fullName: "Shared Phone One",
      phone: "98765 43210",
    });
    const b = await newGuardian({
      fullName: "Shared Phone Two",
      phone: "98765 43210",
    });
    expect(a.id).not.toBe(b.id);
    expect(a.linkId).toBeNull();
    expect(await count("guardians", "phone = '98765 43210'")).toBe(2);
    expect(await count("student_guardians")).toBe(before);
    // Names stay separate and nothing joined them.
    expect((await getGuardian(handle.db, owner, a.id)).fullName).toBe(
      "Shared Phone One",
    );
    expect((await getGuardian(handle.db, owner, b.id)).fullName).toBe(
      "Shared Phone Two",
    );
  });

  it("does not find a guardian by phone number", async () => {
    await newGuardian({ fullName: "Unsearchable Phone", phone: "91234 56789" });
    expect(
      (await listGuardians(handle.db, owner, { search: "91234" })).items,
    ).toEqual([]);
    expect(
      (await listGuardians(handle.db, owner, { search: "unsearchable" })).items,
    ).toHaveLength(1);
  });

  it("refuses a bad phone number", async () => {
    for (const bad of ["", "abc", "123", "12345678901234567890123"]) {
      await expect(newGuardian({ phone: bad })).rejects.toBeInstanceOf(
        ZodError,
      );
    }
  });

  it("edits a guardian and audits only the changed field names", async () => {
    const { id } = await newGuardian({
      fullName: "Edit Me",
      phone: "90000 11111",
    });
    expect(
      await updateGuardian(handle.db, owner, id, {
        fullName: "Edit Me",
        phone: "90000 22222",
      }),
    ).toEqual({ changed: true });
    const [row] = await sql<{ new_values: unknown }>(
      "select new_values from audit_logs where resource_id = $1 and action = 'guardian.updated'",
      [id],
    );
    expect(row!.new_values).toEqual({ changedFields: ["phone"] });
  });

  it("keeps guardian details from a teacher, who may read students only", async () => {
    const { id } = await newGuardian();
    await expect(listGuardians(handle.db, teacher)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    await expect(getGuardian(handle.db, teacher, id)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    await expect(listGuardians(handle.db, accountant)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
  });

  it("lets staff with guardians.manage create, and a principal read but not create", async () => {
    const { id } = await newGuardian({}, assistant);
    expect((await getGuardian(handle.db, principal, id)).id).toBe(id);
    await expect(newGuardian({}, principal)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    await expect(
      updateGuardian(handle.db, principal, id, {
        fullName: "X Y",
        phone: "90000 33333",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("keeps institutes apart and fails closed for a branch-limited person", async () => {
    const { id } = await newGuardian();
    await expect(getGuardian(handle.db, ownerBeta, id)).rejects.toBeInstanceOf(
      GuardianNotFoundError,
    );
    await expect(
      updateGuardian(handle.db, ownerBeta, id, {
        fullName: "X Y",
        phone: "90000 33333",
      }),
    ).rejects.toBeInstanceOf(GuardianNotFoundError);
    expect((await listGuardians(handle.db, assistantNorth)).items).toEqual([]);
    await expect(
      getGuardian(handle.db, assistantNorth, id),
    ).rejects.toBeInstanceOf(GuardianNotFoundError);
    await expect(newGuardian({}, assistantNorth)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
  });
});

describe("links between students and guardians", () => {
  it("supports several guardians for one student and several students for one guardian", async () => {
    const s1 = (await newStudent()).id;
    const s2 = (await newStudent()).id;
    const g1 = (await newGuardian()).id;
    const g2 = (await newGuardian()).id;
    await link(s1, g1);
    await link(s1, g2, { relationshipType: "father", isPrimaryContact: false });
    await link(s2, g1);
    expect(
      (await listLinksForStudent(handle.db, owner, s1))
        .map((l) => l.guardianId)
        .sort(),
    ).toEqual([g1, g2].sort());
    expect(
      (await listLinksForGuardian(handle.db, owner, g1))
        .map((l) => l.studentId)
        .sort(),
    ).toEqual([s1, s2].sort());
    expect(await listLinksForStudent(handle.db, owner, s2)).toHaveLength(1);
  });

  it("creates a guardian from a student's page with an unverified link in one step", async () => {
    const studentId = (await newStudent()).id;
    const created = await createGuardian(
      handle.db,
      owner,
      { fullName: "New For Student", phone: "90000 44444" },
      { studentId, details: details() },
    );
    expect(created.linkId).not.toBeNull();
    const [row] = await listLinksForStudent(handle.db, owner, studentId);
    expect(row).toMatchObject({
      guardianId: created.id,
      verificationStatus: "unverified",
      grantsAccess: false,
    });
    // A failed link rolls the new guardian back too.
    const before = await count("guardians");
    await expect(
      createGuardian(
        handle.db,
        owner,
        { fullName: "Orphan", phone: "90000 55555" },
        { studentId: crypto.randomUUID(), details: details() },
      ),
    ).rejects.toBeInstanceOf(StudentNotFoundError);
    expect(await count("guardians")).toBe(before);
  });

  it("refuses to link the same pair twice", async () => {
    const s = (await newStudent()).id;
    const g = (await newGuardian()).id;
    await link(s, g);
    await expect(link(s, g)).rejects.toBeInstanceOf(DuplicateLinkError);
    expect(
      await count(
        "student_guardians",
        `student_id = '${s}' and guardian_id = '${g}'`,
      ),
    ).toBe(1);
  });

  it("rejects a link across institutes, in the service and in the database", async () => {
    const alphaStudent = (await newStudent()).id;
    const alphaGuardian = (await newGuardian()).id;
    const betaStudent = (
      await createStudent(handle.db, ownerBeta, { fullName: "Beta Kid" })
    ).id;
    const betaGuardian = (
      await createGuardian(handle.db, ownerBeta, {
        fullName: "Beta Parent",
        phone: "90000 66666",
      })
    ).id;
    await expect(
      linkGuardian(handle.db, owner, {
        studentId: betaStudent,
        guardianId: alphaGuardian,
        details: details(),
      }),
    ).rejects.toBeInstanceOf(StudentNotFoundError);
    await expect(
      linkGuardian(handle.db, owner, {
        studentId: alphaStudent,
        guardianId: betaGuardian,
        details: details(),
      }),
    ).rejects.toBeInstanceOf(GuardianNotFoundError);
    await expect(
      linkGuardian(handle.db, ownerBeta, {
        studentId: alphaStudent,
        guardianId: betaGuardian,
        details: details(),
      }),
    ).rejects.toBeInstanceOf(StudentNotFoundError);
    // Even raw SQL cannot join another institute's student to this institute's guardian.
    await expect(
      sql(
        "insert into student_guardians (tenant_id, student_id, guardian_id, relationship_type) values ($1, $2, $3, 'mother')",
        [ids.alpha, betaStudent, alphaGuardian],
      ),
    ).rejects.toThrow(/foreign key/i);
    await expect(
      sql(
        "insert into student_guardians (tenant_id, student_id, guardian_id, relationship_type) values ($1, $2, $3, 'mother')",
        [ids.alpha, alphaStudent, betaGuardian],
      ),
    ).rejects.toThrow(/foreign key/i);
    expect(
      await count("student_guardians", `student_id = '${betaStudent}'`),
    ).toBe(0);
  });

  it("needs the right permission for each step: link, read, verify", async () => {
    const s = (await newStudent()).id;
    const g = (await newGuardian()).id;
    const linkId = await link(s, g);
    await expect(
      linkGuardian(handle.db, principal, {
        studentId: s,
        guardianId: g,
        details: details(),
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      linkGuardian(handle.db, teacher, {
        studentId: s,
        guardianId: g,
        details: details(),
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      listLinksForStudent(handle.db, teacher, s),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      listLinksForGuardian(handle.db, accountant, g),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    // The person who may link (admission assistant) may not verify; the principal may verify but not link.
    await expect(
      verifyLink(handle.db, assistant, linkId, "in_person"),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      revokeLink(handle.db, assistant, linkId, "No longer authorised"),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      verifyLink(handle.db, assistantNorth, linkId, "in_person"),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    expect(
      await verifyLink(handle.db, principal, linkId, "document_checked"),
    ).toEqual({ changed: true });
  });

  it("refuses to verify, change or revoke a link that is not in this institute", async () => {
    const s = (await newStudent()).id;
    const g = (await newGuardian()).id;
    const linkId = await link(s, g);
    await expect(
      verifyLink(handle.db, ownerBeta, linkId, "in_person"),
    ).rejects.toBeInstanceOf(LinkNotFoundError);
    await expect(
      revokeLink(handle.db, ownerBeta, linkId, "Not mine to revoke"),
    ).rejects.toBeInstanceOf(LinkNotFoundError);
    await expect(
      updateLinkDetails(handle.db, ownerBeta, linkId, details()),
    ).rejects.toBeInstanceOf(LinkNotFoundError);
    await expect(
      verifyLink(handle.db, owner, "not-an-id", "in_person"),
    ).rejects.toBeInstanceOf(LinkNotFoundError);
    const [row] = await sql<{ verification_status: string }>(
      "select verification_status from student_guardians where id = $1",
      [linkId],
    );
    expect(row!.verification_status).toBe("unverified");
  });
});

describe("what a link grants", () => {
  it("grants nothing until verified, and a shared phone number grants nothing at all", async () => {
    const s = (await newStudent()).id;
    const claimed = (
      await newGuardian({ fullName: "Claimed Parent", phone: "99999 00001" })
    ).id;
    const sameNumber = (
      await newGuardian({ fullName: "Same Number", phone: "99999 00001" })
    ).id;
    const linkId = await link(s, claimed);
    const scope = (guardianId: string) => ({
      tenantId: ids.alpha!,
      guardianId,
    });
    // Linked but unverified.
    expect(
      await listStudentsGuardianMayAccess(handle.db, scope(claimed)),
    ).toEqual([]);
    expect(
      await guardianMayAccess(
        handle.db,
        { ...scope(claimed), studentId: s },
        "fees",
      ),
    ).toBe(false);
    await verifyLink(handle.db, owner, linkId, "in_person");
    // Verified: only the permitted areas, only for the linked guardian.
    expect(
      await listStudentsGuardianMayAccess(handle.db, scope(claimed)),
    ).toEqual([
      {
        studentId: s,
        relationshipType: "mother",
        permittedAccess: ["attendance", "fees"],
      },
    ]);
    expect(
      await guardianMayAccess(
        handle.db,
        { ...scope(claimed), studentId: s },
        "fees",
      ),
    ).toBe(true);
    expect(
      await guardianMayAccess(
        handle.db,
        { ...scope(claimed), studentId: s },
        "results",
      ),
    ).toBe(false);
    // Another guardian with the very same phone number gets nothing.
    expect(
      await listStudentsGuardianMayAccess(handle.db, scope(sameNumber)),
    ).toEqual([]);
    expect(
      await guardianMayAccess(
        handle.db,
        { ...scope(sameNumber), studentId: s },
        "attendance",
      ),
    ).toBe(false);
    // Another institute's id cannot reach this guardian's links.
    expect(
      await listStudentsGuardianMayAccess(handle.db, {
        tenantId: ids.beta!,
        guardianId: claimed,
      }),
    ).toEqual([]);
  });

  it("never lets the last guardian with access be revoked, and allows it once another has access", async () => {
    const s = (await newStudent()).id;
    const g1 = await link(s, (await newGuardian()).id);
    await verifyLink(handle.db, owner, g1, "in_person");
    await expect(
      revokeLink(handle.db, owner, g1, "Wrong person"),
    ).rejects.toBeInstanceOf(LastGuardianError);
    const [still] = await listLinksForStudent(handle.db, owner, s);
    expect(still).toMatchObject({ accessStatus: "active", grantsAccess: true });

    // An unverified second guardian grants nothing, so it does not count as "someone else".
    const g2 = await link(s, (await newGuardian()).id);
    await expect(
      revokeLink(handle.db, owner, g1, "Wrong person"),
    ).rejects.toBeInstanceOf(LastGuardianError);
    await verifyLink(handle.db, owner, g2, "in_person");
    expect(await revokeLink(handle.db, owner, g1, "Wrong person")).toEqual({
      changed: true,
    });

    // Now g2 is the last one with access.
    await expect(
      revokeLink(handle.db, owner, g2, "Also wrong"),
    ).rejects.toBeInstanceOf(LastGuardianError);

    // Revoking a link that grants nothing is always fine, and verifying again restores the first.
    const lone = (await newStudent()).id;
    const unverified = await link(lone, (await newGuardian()).id);
    expect(
      await revokeLink(handle.db, owner, unverified, "Claim wrong"),
    ).toEqual({
      changed: true,
    });
    await verifyLink(handle.db, owner, g1, "in_person");
    expect(
      await revokeLink(handle.db, owner, g2, "Replaced by another"),
    ).toEqual({ changed: true });
  });

  it("grants nothing after revocation, and verifying again restores it", async () => {
    const s = (await newStudent()).id;
    const g = (await newGuardian()).id;
    const linkId = await link(s, g);
    const scope = { tenantId: ids.alpha!, guardianId: g };
    await verifyLink(handle.db, owner, linkId, "in_person");
    // A student must keep one guardian with access, so a second verified guardian is linked first.
    const backup = await link(s, (await newGuardian()).id);
    await verifyLink(handle.db, owner, backup, "in_person");
    expect(await listStudentsGuardianMayAccess(handle.db, scope)).toHaveLength(
      1,
    );
    expect(
      await revokeLink(handle.db, owner, linkId, "Custody arrangement changed"),
    ).toEqual({ changed: true });
    expect(await listStudentsGuardianMayAccess(handle.db, scope)).toEqual([]);
    const [revoked] = await listLinksForStudent(handle.db, owner, s);
    expect(revoked).toMatchObject({
      verificationStatus: "verified",
      accessStatus: "revoked",
      grantsAccess: false,
    });
    expect(revoked!.revokedAt).toBeInstanceOf(Date);
    // Revoking again changes nothing.
    expect(await revokeLink(handle.db, owner, linkId, "Again")).toEqual({
      changed: false,
    });
    expect(
      await verifyLink(handle.db, owner, linkId, "document_checked"),
    ).toEqual({ changed: true });
    expect(await listStudentsGuardianMayAccess(handle.db, scope)).toHaveLength(
      1,
    );
    const [restored] = await sql<{
      access_status: string;
      revoked_at: Date | null;
      revoked_by_user_id: string | null;
    }>(
      "select access_status, revoked_at, revoked_by_user_id from student_guardians where id = $1",
      [linkId],
    );
    expect(restored).toMatchObject({
      access_status: "active",
      revoked_at: null,
      revoked_by_user_id: null,
    });
  });

  it("revokes an unverified link as well, and it then grants nothing even once verified... until verified again", async () => {
    const s = (await newStudent()).id;
    const g = (await newGuardian()).id;
    const linkId = await link(s, g);
    await revokeLink(handle.db, owner, linkId, "Claim was wrong");
    expect(
      linkGrantsAccess({
        verificationStatus: "unverified",
        accessStatus: "revoked",
      }),
    ).toBe(false);
    expect(
      await listStudentsGuardianMayAccess(handle.db, {
        tenantId: ids.alpha!,
        guardianId: g,
      }),
    ).toEqual([]);
  });

  it("is decided by one rule: verified and not revoked", () => {
    expect(
      linkGrantsAccess({
        verificationStatus: "verified",
        accessStatus: "active",
      }),
    ).toBe(true);
    expect(
      linkGrantsAccess({
        verificationStatus: "verified",
        accessStatus: "revoked",
      }),
    ).toBe(false);
    expect(
      linkGrantsAccess({
        verificationStatus: "unverified",
        accessStatus: "active",
      }),
    ).toBe(false);
    expect(linkGrantsAccess({ verificationStatus: "", accessStatus: "" })).toBe(
      false,
    );
  });

  it("sends a verified link back to unverified when its relationship changes, but not for other edits", async () => {
    const s = (await newStudent()).id;
    const g = (await newGuardian()).id;
    const linkId = await link(s, g);
    await verifyLink(handle.db, owner, linkId, "in_person");
    const scope = { tenantId: ids.alpha!, guardianId: g };
    expect(
      await updateLinkDetails(
        handle.db,
        owner,
        linkId,
        details({ mayReceiveMessages: true, permittedAccess: ["attendance"] }),
      ),
    ).toEqual({ changed: true, verificationReset: false });
    expect(await listStudentsGuardianMayAccess(handle.db, scope)).toHaveLength(
      1,
    );
    expect(
      await updateLinkDetails(
        handle.db,
        owner,
        linkId,
        details({
          relationshipType: "legal_guardian",
          mayReceiveMessages: true,
          permittedAccess: ["attendance"],
        }),
      ),
    ).toEqual({ changed: true, verificationReset: true });
    expect(await listStudentsGuardianMayAccess(handle.db, scope)).toEqual([]);
    const [row] = await sql<{
      verification_status: string;
      verified_by_user_id: string | null;
      verification_method: string | null;
    }>(
      "select verification_status, verified_by_user_id, verification_method from student_guardians where id = $1",
      [linkId],
    );
    expect(row).toEqual({
      verification_status: "unverified",
      verified_by_user_id: null,
      verification_method: null,
    });
    expect(
      await updateLinkDetails(
        handle.db,
        owner,
        linkId,
        details({
          relationshipType: "legal_guardian",
          mayReceiveMessages: true,
          permittedAccess: ["attendance"],
        }),
      ),
    ).toEqual({ changed: false, verificationReset: false });
  });

  it("stores permitted areas from the allowed list only, and never assumes messaging consent", async () => {
    const s = (await newStudent()).id;
    const g = (await newGuardian()).id;
    await expect(
      link(s, g, { permittedAccess: ["attendance", "payroll"] }),
    ).rejects.toBeInstanceOf(ZodError);
    await expect(
      link(s, g, { relationshipType: "cousin" }),
    ).rejects.toBeInstanceOf(ZodError);
    const linkId = await linkGuardian(handle.db, owner, {
      studentId: s,
      guardianId: g,
      details: { relationshipType: "father" },
    });
    const [row] = await sql<{
      may_receive_messages: boolean;
      permitted_access: string[];
      is_primary_contact: boolean;
    }>(
      "select may_receive_messages, permitted_access, is_primary_contact from student_guardians where id = $1",
      [linkId.id],
    );
    expect(row).toEqual({
      may_receive_messages: false,
      permitted_access: [],
      is_primary_contact: false,
    });
  });
});

describe("the activity log", () => {
  it("records linking, verifying and revoking with the actor and ids, and the revoke reason", async () => {
    const s = (await newStudent()).id;
    const g = (await newGuardian()).id;
    const linkId = await link(s, g);
    await verifyLink(handle.db, principal, linkId, "in_person");
    const backup = await link(s, (await newGuardian()).id);
    await verifyLink(handle.db, principal, backup, "in_person");
    await revokeLink(
      handle.db,
      principal,
      linkId,
      "Guardian asked to be removed",
    );
    const rows = await sql<{
      action: string;
      actor_user_id: string;
      previous_values: Record<string, unknown> | null;
      new_values: Record<string, unknown> | null;
      reason: string | null;
    }>(
      "select action, actor_user_id, previous_values, new_values, reason from audit_logs where resource_id = $1",
      [linkId],
    );
    expect(rows.map((r) => r.action).sort()).toEqual([
      "student_guardian.linked",
      "student_guardian.revoked",
      "student_guardian.verified",
    ]);
    const by = (action: string) => rows.find((r) => r.action === action)!;
    expect(by("student_guardian.linked").actor_user_id).toBe(owner.userId);
    expect(by("student_guardian.linked").new_values).toMatchObject({
      studentId: s,
      guardianId: g,
      verificationStatus: "unverified",
    });
    expect(by("student_guardian.verified").actor_user_id).toBe(
      principal.userId,
    );
    expect(by("student_guardian.verified").new_values).toMatchObject({
      verificationStatus: "verified",
      method: "in_person",
    });
    expect(by("student_guardian.revoked").actor_user_id).toBe(principal.userId);
    expect(by("student_guardian.revoked").previous_values).toMatchObject({
      accessStatus: "active",
    });
    expect(by("student_guardian.revoked").new_values).toEqual({
      accessStatus: "revoked",
    });
    expect(by("student_guardian.revoked").reason).toBe(
      "Guardian asked to be removed",
    );
  });

  it("requires a real reason to revoke, and records nothing when it is missing", async () => {
    const s = (await newStudent()).id;
    const g = (await newGuardian()).id;
    const linkId = await link(s, g);
    for (const bad of ["", "  ", "x"]) {
      await expect(
        revokeLink(handle.db, owner, linkId, bad),
      ).rejects.toBeInstanceOf(ZodError);
    }
    expect(
      await count(
        "audit_logs",
        `resource_id = '${linkId}' and action = 'student_guardian.revoked'`,
      ),
    ).toBe(0);
    await expect(
      verifyLink(handle.db, owner, linkId, "telepathy"),
    ).rejects.toBeInstanceOf(ZodError);
  });

  it("never holds a name or a phone number", async () => {
    const studentId = (
      await createStudent(handle.db, owner, {
        fullName: "Privacyname Childson",
        dateOfBirth: "2010-10-10",
      })
    ).id;
    const guardianId = (
      await createGuardian(handle.db, owner, {
        fullName: "Privacyname Parentson",
        phone: "97531 86420",
      })
    ).id;
    const linkId = await link(studentId, guardianId);
    await verifyLink(handle.db, owner, linkId, "in_person");
    await updateStudent(handle.db, owner, studentId, {
      fullName: "Privacyname Renamed",
      dateOfBirth: "2010-10-11",
    });
    await updateGuardian(handle.db, owner, guardianId, {
      fullName: "Privacyname Parentson",
      phone: "97531 86421",
    });
    const text = (
      await sql<{ t: string }>(
        "select coalesce(string_agg(row_to_json(a)::text, ' '), '') as t from audit_logs a where a.action like 'student%' or a.action like 'guardian%'",
      )
    )[0]!.t;
    expect(text.length).toBeGreaterThan(0);
    for (const secret of [
      "Privacyname",
      "Childson",
      "Parentson",
      "97531",
      "86420",
      "2010-10",
    ]) {
      expect(text).not.toContain(secret);
    }
  });
});

describe("database guards", () => {
  it("refuses a half-verified or half-revoked link, and an unknown relationship or area", async () => {
    const s = (await newStudent()).id;
    const g = (await newGuardian()).id;
    const base = (extra: string) =>
      sql(
        `insert into student_guardians (tenant_id, student_id, guardian_id, relationship_type${extra.split("|")[0]}) values ($1, $2, $3, 'mother'${extra.split("|")[1] ?? ""})`,
        [ids.alpha, s, g],
      );
    await expect(base(", verification_status|, 'verified'")).rejects.toThrow(
      /verification_complete/,
    );
    await expect(base(", access_status|, 'revoked'")).rejects.toThrow(
      /revocation_complete/,
    );
    await expect(base(", permitted_access|, ARRAY['payroll']")).rejects.toThrow(
      /permitted_access_valid/,
    );
    await expect(
      sql(
        "insert into student_guardians (tenant_id, student_id, guardian_id, relationship_type) values ($1, $2, $3, 'cousin')",
        [ids.alpha, s, g],
      ),
    ).rejects.toThrow(/relationship_valid/);
  });

  it("will not move an existing link to another student, guardian or institute", async () => {
    const s = (await newStudent()).id;
    const other = (await newStudent()).id;
    const g = (await newGuardian()).id;
    const linkId = await link(s, g);
    await expect(
      sql("update student_guardians set student_id = $1 where id = $2", [
        other,
        linkId,
      ]),
    ).rejects.toThrow(/cannot be moved/);
    await expect(
      sql("update student_guardians set guardian_id = $1 where id = $2", [
        (await newGuardian()).id,
        linkId,
      ]),
    ).rejects.toThrow(/cannot be moved/);
  });

  it("does not make a phone number or a name unique", async () => {
    const indexes = await sql<{ indexdef: string }>(
      "select indexdef from pg_indexes where tablename in ('guardians', 'students')",
    );
    expect(
      indexes.some(
        (i) => /UNIQUE/.test(i.indexdef) && /phone/.test(i.indexdef),
      ),
    ).toBe(false);
    expect(
      indexes.some(
        (i) =>
          /UNIQUE/.test(i.indexdef) &&
          /full_name|date_of_birth/.test(i.indexdef),
      ),
    ).toBe(false);
  });
});
