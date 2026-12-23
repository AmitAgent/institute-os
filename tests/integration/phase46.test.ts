import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type DbHandle } from "@/lib/db";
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
import {
  FamilyRequestError,
  FollowupError,
  familyHistory,
  getEnquiryFollowup,
  getFamilyRequest,
  getMyRequest,
  listDueFollowups,
  listFamilyRequests,
  listMyRequests,
  logEnquiryActivity,
  raiseMyRequest,
  raiseRequestForFamily,
  replyToFamilyRequest,
  replyToMyRequest,
  resolveFamilyRequest,
  setEnquiryFollowup,
  updateFamilyRequest,
} from "@/modules/family-desk";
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
  AnnouncementError,
  getPublicAnnouncements,
  saveAnnouncement,
  setAnnouncementStatus,
} from "@/modules/public-site";
import { institutionToday } from "@/modules/staff";
import { createGuardian } from "@/modules/students/guardians";
import { linkGuardian, verifyLink } from "@/modules/students/links";
import { createGuardianPortalAccess } from "@/modules/students/portal-access";
import { templateClause } from "./template-db";

/**
 * Phase 46 acceptance tests (ADR-0053) on a real, throwaway PostgreSQL database: enquiry follow-ups and overdue
 * escalation, family requests from the portal and from staff, one family never seeing another's, internal notes
 * hidden from parents, frozen history, website announcements that never name a student; tenant isolation and wrong
 * roles.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");
const testDbName = `institute_os_p46_${process.pid}_${Date.now()}`;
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
let coordinatorSouth: AccessContext; // branch coordinator limited to South
let accountant: AccessContext;
let teacher: AccessContext;
let parentA: AccessContext;
let parentB: AccessContext;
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
async function contextOf(userId: string, tenantId: string) {
  const result = await resolveAccess(handle.db, { userId, tenantId });
  if (!result.ok) throw new Error(`expected access, got ${result.reason}`);
  return result.context;
}
async function member(
  tenantId: string,
  email: string,
  roleKey: string,
  branchIds?: string[],
) {
  const userId = await makeUser(email);
  await grantMembershipUnchecked(handle.db, { tenantId, userId }, script);
  await assignRoleUnchecked(handle.db, { tenantId, userId, roleKey }, script);
  if (branchIds)
    await setBranchScopeUnchecked(
      handle.db,
      { tenantId, userId, branchIds },
      script,
    );
  return contextOf(userId, tenantId);
}
let child = 0;
async function enrol(pairId: string, name?: string) {
  const { id } = await createApplication(handle.db, owner, {
    applicantName: name ?? `Desk Child ${String(++child).padStart(2, "0")}`,
    dateOfBirth: "2014-06-30",
    guardianName: `Applicant Guardian ${child}`,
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
  return row!.student_id;
}
let parents = 0;
async function parentOf(studentId: string) {
  const { id: guardianId } = await createGuardian(handle.db, owner, {
    fullName: `Desk Parent ${++parents}`,
    phone: "98765 43210",
  });
  const { id: linkId } = await linkGuardian(handle.db, owner, {
    studentId,
    guardianId,
    details: {
      relationshipType: "father",
      isPrimaryContact: true,
      mayReceiveMessages: true,
      permittedAccess: ["results"],
    },
  });
  await verifyLink(handle.db, owner, linkId, "in_person");
  const email = `p46.parent.${parents}@example.in`;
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
  return { guardianId, context: await contextOf(user!.id, ids.alpha!) };
}
async function enquiry(branchId: string | null, tenantId = ids.alpha!) {
  const [row] = await sql<{ id: string }>(
    `insert into admission_enquiries
       (tenant_id, branch_id, child_name, guardian_name, phone, consent_notice_text)
     values ($1, $2, 'Enquiry Child', 'Enquiry Guardian', '90000 00000', 'Consent wording') returning id`,
    [tenantId, branchId],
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
  const school = (
    await createProgram(handle.db, owner, {
      code: "school",
      name: "School",
      academicModel: "school",
    })
  ).id;
  ids.pNorth = (
    await offerProgramAtBranch(handle.db, owner, {
      branchId: ids.north,
      programId: school,
    })
  ).id;
  coordinatorSouth = await member(
    ids.alpha,
    "coord-south@example.in",
    "branch_coordinator",
    [ids.south],
  );
  accountant = await member(ids.alpha, "accounts@example.in", "accountant");
  teacher = await member(ids.alpha, "teacher@example.in", "teacher");
  ids.kidA = await enrol(ids.pNorth, "Aarav Sharma");
  ids.kidB = await enrol(ids.pNorth);
  const a = await parentOf(ids.kidA);
  const b = await parentOf(ids.kidB);
  ids.guardianA = a.guardianId;
  ids.guardianB = b.guardianId;
  parentA = a.context;
  parentB = b.context;
}, 120_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("Phase 46: enquiry follow-ups", () => {
  it("assigns an owner and date, logs calls, moves the date, and shows overdue ones", async () => {
    const id = await enquiry(ids.north!);
    await setEnquiryFollowup(handle.db, owner, {
      enquiryId: id,
      assignedMembershipId: accountant.membershipId,
      dueOn: shiftDay(TODAY, -2),
    });
    let view = await getEnquiryFollowup(handle.db, owner, id);
    expect(view.assignedMembershipId).toBe(accountant.membershipId);
    expect(view.overdue).toBe(true);
    expect(
      (await listDueFollowups(handle.db, owner, { overdueOnly: true })).map(
        (f) => f.enquiryId,
      ),
    ).toContain(id);

    await logEnquiryActivity(handle.db, owner, {
      enquiryId: id,
      kind: "call",
      outcome: "call_back",
      note: "Asked us to call after 6 pm",
      nextFollowUpOn: shiftDay(TODAY, 3),
    });
    view = await getEnquiryFollowup(handle.db, owner, id);
    expect(view.dueOn).toBe(shiftDay(TODAY, 3));
    expect(view.overdue).toBe(false);
    expect(view.activities).toHaveLength(1);
    const [enq] = await sql<{ status: string }>(
      "select status from admission_enquiries where id = $1",
      [id],
    );
    expect(enq!.status).toBe("contacted");

    // A note needs an outcome or text; an owner must work in the enquiry's branch.
    await expect(
      logEnquiryActivity(handle.db, owner, { enquiryId: id, kind: "note" }),
    ).rejects.toThrow();
    const southOnly = await member(
      ids.alpha!,
      "south-admissions@example.in",
      "admission_assistant",
      [ids.south!],
    );
    await expect(
      setEnquiryFollowup(handle.db, owner, {
        enquiryId: id,
        assignedMembershipId: southOnly.membershipId,
      }),
    ).rejects.toBeInstanceOf(FollowupError);

    // Activity rows are history.
    await expect(
      sql(
        "update enquiry_activities set note = 'changed' where enquiry_id = $1",
        [id],
      ),
    ).rejects.toThrow(/history/);
    await expect(
      sql("delete from enquiry_activities where enquiry_id = $1", [id]),
    ).rejects.toThrow(/history/);
  });

  it("is refused for wrong roles, other branches and other institutes", async () => {
    const id = await enquiry(ids.north!);
    await expect(
      setEnquiryFollowup(handle.db, teacher, { enquiryId: id }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      logEnquiryActivity(handle.db, coordinatorSouth, {
        enquiryId: id,
        kind: "call",
        outcome: "reached",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      setEnquiryFollowup(handle.db, ownerBeta, { enquiryId: id }),
    ).rejects.toBeInstanceOf(FollowupError);
    expect(
      (await listDueFollowups(handle.db, ownerBeta)).map((f) => f.enquiryId),
    ).not.toContain(id);
  });
});

describe("Phase 46: family requests", () => {
  it("a parent raises one about their own child only, and never sees another family's", async () => {
    await expect(
      raiseMyRequest(handle.db, parentA, {
        kind: "complaint",
        category: "transport",
        studentId: ids.kidB,
        subject: "Bus late",
        body: "The bus was late twice this week.",
      }),
    ).rejects.toBeInstanceOf(FamilyRequestError);
    const { id } = await raiseMyRequest(handle.db, parentA, {
      kind: "complaint",
      category: "transport",
      studentId: ids.kidA,
      subject: "Bus late",
      body: "The bus was late twice this week.",
    });
    expect((await listMyRequests(handle.db, parentA)).map((r) => r.id)).toEqual(
      [id],
    );
    expect(await listMyRequests(handle.db, parentB)).toEqual([]);
    expect(await getMyRequest(handle.db, parentB, id)).toBeNull();
    await expect(
      replyToMyRequest(handle.db, parentB, { requestId: id, body: "Me too" }),
    ).rejects.toBeInstanceOf(FamilyRequestError);
    // Parents cannot use the staff side.
    await expect(listFamilyRequests(handle.db, parentA)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    ids.requestA = id;
  });

  it("staff assign, answer, note internally, resolve; the parent sees the answer but not the note", async () => {
    const id = ids.requestA!;
    const listed = await listFamilyRequests(handle.db, owner);
    const row = listed.find((r) => r.id === id)!;
    expect(row.kind).toBe("complaint");
    expect(row.priority).toBe("high");

    await updateFamilyRequest(handle.db, owner, {
      requestId: id,
      assignedMembershipId: accountant.membershipId,
      priority: "urgent",
    });
    await replyToFamilyRequest(handle.db, owner, {
      requestId: id,
      body: "Driver has a family emergency; checking cover.",
      internal: true,
    });
    await replyToFamilyRequest(handle.db, owner, {
      requestId: id,
      body: "We are sorry. The route timing is being fixed.",
    });
    const staffView = await getFamilyRequest(handle.db, owner, id);
    expect(staffView!.status).toBe("in_progress");
    expect(staffView!.messages.map((x) => x.internal)).toEqual([true, false]);

    const parentView = await getMyRequest(handle.db, parentA, id);
    expect(parentView!.messages).toHaveLength(1);
    expect(parentView!.messages[0]!.body).toMatch(/route timing/);

    await resolveFamilyRequest(handle.db, owner, {
      requestId: id,
      resolution: "New driver from Monday.",
    });
    // A parent reply reopens a resolved request.
    await replyToMyRequest(handle.db, parentA, {
      requestId: id,
      body: "Still late today.",
    });
    expect((await getMyRequest(handle.db, parentA, id))!.status).toBe("open");

    await resolveFamilyRequest(handle.db, owner, {
      requestId: id,
      resolution: "Confirmed on time all week.",
      close: true,
    });
    await expect(
      replyToMyRequest(handle.db, parentA, { requestId: id, body: "Thanks" }),
    ).rejects.toBeInstanceOf(FamilyRequestError);
    await expect(
      sql("update family_requests set priority = 'low' where id = $1", [id]),
    ).rejects.toThrow(/closed request never changes/);
    await expect(
      sql("update family_requests set body = 'rewritten' where id = $1", [id]),
    ).rejects.toThrow();
    await expect(
      sql("delete from family_requests where id = $1", [id]),
    ).rejects.toThrow(/never deleted/);
    await expect(
      sql(
        "update family_request_messages set body = 'x' where request_id = $1",
        [id],
      ),
    ).rejects.toThrow(/history/);
  });

  it("overdue requests are listed for escalation; branch, role and institute limits hold", async () => {
    const { id } = await raiseRequestForFamily(handle.db, owner, {
      guardianId: ids.guardianB!,
      studentId: ids.kidB,
      kind: "meeting",
      category: "academics",
      priority: "low",
      subject: "Meet the class teacher",
      body: "Father asked at the gate to meet the class teacher.",
    });
    await sql(
      "update family_requests set due_at = now() - interval '1 hour' where id = $1",
      [id],
    );
    expect(
      (await listFamilyRequests(handle.db, owner, { overdueOnly: true })).map(
        (r) => r.id,
      ),
    ).toContain(id);
    // The coordinator works only in South; the child is in North.
    expect(await listFamilyRequests(handle.db, coordinatorSouth)).toEqual([]);
    expect(await getFamilyRequest(handle.db, coordinatorSouth, id)).toBeNull();
    await expect(
      updateFamilyRequest(handle.db, coordinatorSouth, {
        requestId: id,
        priority: "high",
      }),
    ).rejects.toBeInstanceOf(FamilyRequestError);
    // The accountant reads but does not manage.
    expect(
      (await listFamilyRequests(handle.db, accountant)).map((r) => r.id),
    ).toContain(id);
    await expect(
      replyToFamilyRequest(handle.db, accountant, {
        requestId: id,
        body: "Hi",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(listFamilyRequests(handle.db, teacher)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    // Another institute sees nothing and cannot raise one for this family.
    expect(await listFamilyRequests(handle.db, ownerBeta)).toEqual([]);
    expect(await getFamilyRequest(handle.db, ownerBeta, id)).toBeNull();
    await expect(
      raiseRequestForFamily(handle.db, ownerBeta, {
        guardianId: ids.guardianB!,
        kind: "query",
        category: "fees",
        subject: "Fees",
        body: "Question about fees",
      }),
    ).rejects.toBeInstanceOf(FamilyRequestError);

    const history = await familyHistory(handle.db, owner, ids.guardianB!);
    expect(history!.requests!.map((r) => r.id)).toContain(id);
    expect(history!.children.map((c) => c.studentId)).toEqual([ids.kidB]);
    expect(
      await familyHistory(handle.db, ownerBeta, ids.guardianB!),
    ).toBeNull();
  });
});

describe("Phase 46: website announcements", () => {
  it("publishes, shows publicly until expiry, refuses student names, and freezes published text", async () => {
    await expect(
      saveAnnouncement(handle.db, owner, {
        title: "Congratulations",
        body: "Well done aarav  SHARMA on winning the quiz!",
      }),
    ).rejects.toBeInstanceOf(AnnouncementError);

    const { id } = await saveAnnouncement(handle.db, owner, {
      title: "Admissions open",
      body: "Admissions for the new session are open.",
    });
    expect(await getPublicAnnouncements(handle.db, ids.alpha!)).toEqual([]);
    await setAnnouncementStatus(handle.db, owner, {
      announcementId: id,
      action: "publish",
    });
    const shown = await getPublicAnnouncements(handle.db, ids.alpha!);
    expect(shown.map((a) => a.title)).toEqual(["Admissions open"]);
    expect(Object.keys(shown[0]!)).not.toContain("id");
    expect(await getPublicAnnouncements(handle.db, ids.beta!)).toEqual([]);

    await expect(
      sql("update public_announcements set body = 'changed' where id = $1", [
        id,
      ]),
    ).rejects.toThrow(/never changes/);

    const expired = await saveAnnouncement(handle.db, owner, {
      title: "Old news",
      body: "This one has ended.",
      expiresOn: shiftDay(TODAY, -1),
    });
    await setAnnouncementStatus(handle.db, owner, {
      announcementId: expired.id,
      action: "publish",
    });
    await setAnnouncementStatus(handle.db, owner, {
      announcementId: id,
      action: "archive",
    });
    expect(await getPublicAnnouncements(handle.db, ids.alpha!)).toEqual([]);

    await expect(
      saveAnnouncement(handle.db, coordinatorSouth, {
        title: "Hello",
        body: "From a branch",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      setAnnouncementStatus(handle.db, ownerBeta, {
        announcementId: expired.id,
        action: "archive",
      }),
    ).rejects.toBeInstanceOf(AnnouncementError);
  });
});
