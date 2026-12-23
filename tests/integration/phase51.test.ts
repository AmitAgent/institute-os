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
  setBranchScopeUnchecked,
} from "@/modules/identity-access/membership-store";
import {
  AccessDeniedError,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { ensureRoleTemplates } from "@/modules/identity-access/role-sync";
import {
  MeetingError,
  addSitting,
  bookForFamily,
  cancelBookingForFamily,
  createPtmDay,
  getPtmDay,
  listPtmDays,
  recordMeetingOutcome,
  removeSitting,
  setPtmDayStatus,
  sittingChoices,
  updatePtmDay,
  updateSitting,
} from "@/modules/meetings";
import {
  createBranch,
  createProgram,
  offerProgramAtBranch,
} from "@/modules/organisation";
import {
  bookMyMeeting,
  cancelMyMeeting,
  listMyMeetings,
} from "@/modules/parent-portal";
import {
  assignStaffToBranchProgram,
  assignTeacher,
  createStaff,
  institutionToday,
  linkStaffAccount,
} from "@/modules/staff";
import { createGuardian } from "@/modules/students/guardians";
import { linkGuardian, verifyLink } from "@/modules/students/links";
import { createGuardianPortalAccess } from "@/modules/students/portal-access";
import { templateClause } from "./template-db";

/**
 * Phase 51 acceptance tests (ADR-0059) on a real, throwaway PostgreSQL database: meeting days, teachers' sittings,
 * families booking only their own children's teachers, one meeting per slot and per child and teacher (also under
 * concurrency), booking windows, teachers seeing only their own meetings, staff-only outcome notes, database guards,
 * tenant isolation and wrong roles.
 */
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl)
  throw new Error("DATABASE_URL is required for integration tests");
const testDbName = `institute_os_p51_${process.pid}_${Date.now()}`;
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
const kids = {} as Record<string, string>;
let owner: AccessContext;
let ownerBeta: AccessContext;
let principal: AccessContext;
let coordinatorSouth: AccessContext;
let teacherA: AccessContext; // maths in 5A
let teacherB: AccessContext; // English in 5B
let parent1: AccessContext; // child s1 in 5A
let parent2: AccessContext; // child s2 in 5A
let parent3: AccessContext; // child s3 in 5B
let parent4: AccessContext; // child s4 in 5A
let TODAY: string;
let DAY: string; // the main meeting day, three days ahead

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
  await sql(
    "insert into tenant_settings (tenant_id, timezone) values ($1, 'Asia/Kolkata')",
    [row!.id],
  );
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
async function staffMember(fullName: string, context?: AccessContext) {
  const { id: staffId } = await createStaff(handle.db, owner, {
    fullName,
    homeBranchId: ids.north!,
    employmentStatus: "active",
  });
  if (context)
    await linkStaffAccount(handle.db, owner, staffId, context.membershipId);
  await assignStaffToBranchProgram(handle.db, owner, {
    staffId,
    branchProgramId: ids.pSchool!,
    startsOn: shiftDay(TODAY, -90),
  });
  return staffId;
}
let child = 0;
async function enrol(sectionId: string) {
  const { id } = await createApplication(handle.db, owner, {
    applicantName: `Meeting Child ${String(++child).padStart(2, "0")}`,
    dateOfBirth: "2014-06-30",
    guardianName: `Applicant Guardian ${child}`,
    guardianPhone: "90000 12345",
  });
  await confirmNewStudent(handle.db, owner, id);
  await selectBranchProgram(handle.db, owner, id, ids.pSchool!);
  await submitApplication(handle.db, owner, id);
  await approveApplication(handle.db, owner, id);
  const { enrollmentId } = await activateApplication(handle.db, owner, id);
  await placeEnrollmentInSection(handle.db, owner, { enrollmentId, sectionId });
  const [row] = await sql<{ student_id: string }>(
    "select student_id from student_enrollments where id = $1",
    [enrollmentId],
  );
  return row!.student_id;
}
let parents = 0;
async function parentOf(studentId: string) {
  const { id: guardianId } = await createGuardian(handle.db, owner, {
    fullName: `Meeting Parent ${++parents}`,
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
  const email = `p51.parent.${parents}@example.in`;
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
  return contextOf(user!.id, ids.alpha!);
}
const reason = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: unknown) =>
      e instanceof MeetingError
        ? e.reason
        : e instanceof AccessDeniedError
          ? "denied"
          : String(e),
  );
const sittingOf = async (dayId: string, name: string) => {
  const d = await getPtmDay(handle.db, principal, dayId);
  return d!.sittings.find((s) => s.teacherName === name)!.id;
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
  TODAY = await institutionToday(handle.db, ids.alpha);
  DAY = shiftDay(TODAY, 3);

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
  ids.english = (
    await createSubject(handle.db, owner, {
      branchProgramId: ids.pSchool,
      name: "English",
    })
  ).id;

  principal = await member(ids.alpha, "principal@example.in", "principal");
  coordinatorSouth = await member(
    ids.alpha,
    "coord-south@example.in",
    "branch_coordinator",
    [ids.south],
  );
  teacherA = await member(ids.alpha, "teacher-a@example.in", "teacher");
  teacherB = await member(ids.alpha, "teacher-b@example.in", "teacher");
  ids.staffA = await staffMember("Maths Teacher", teacherA);
  ids.staffB = await staffMember("English Teacher", teacherB);
  ids.counsellor = await staffMember("Counsellor");
  // Works in another branch only: never a choice for a North day.
  const { id: farStaff } = await createStaff(handle.db, owner, {
    fullName: "South Teacher",
    homeBranchId: ids.south,
    employmentStatus: "active",
  });
  ids.far = farStaff;
  await assignTeacher(handle.db, owner, {
    staffId: ids.staffA,
    kind: "subject_teacher",
    sectionId: ids.secA,
    subjectId: ids.maths,
    startsOn: shiftDay(TODAY, -60),
  });
  await assignTeacher(handle.db, owner, {
    staffId: ids.staffB,
    kind: "subject_teacher",
    sectionId: ids.secB,
    subjectId: ids.english,
    startsOn: shiftDay(TODAY, -60),
  });
  kids.s1 = await enrol(ids.secA);
  kids.s2 = await enrol(ids.secA);
  kids.s3 = await enrol(ids.secB);
  kids.s4 = await enrol(ids.secA);
  parent1 = await parentOf(kids.s1);
  parent2 = await parentOf(kids.s2);
  parent3 = await parentOf(kids.s3);
  parent4 = await parentOf(kids.s4);
}, 240_000);

afterAll(async () => {
  await handle?.pool.end();
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`);
  await admin.end();
});

describe("setting up a meeting day (51)", () => {
  it("only ptm.manage in the day's branch creates one, never for a past date", async () => {
    const day = {
      branchId: ids.north!,
      title: "Term 1 PTM",
      heldOn: DAY,
      slotMinutes: "10",
      note: "Bring the report card.",
    };
    expect(await reason(createPtmDay(handle.db, teacherA, day))).toBe("denied");
    expect(await reason(createPtmDay(handle.db, coordinatorSouth, day))).toBe(
      "denied",
    );
    expect(
      await reason(
        createPtmDay(handle.db, principal, {
          ...day,
          heldOn: shiftDay(TODAY, -1),
        }),
      ),
    ).toBe("past");
    ids.day = (await createPtmDay(handle.db, principal, day)).id;
    const [audit] = await sql<{ action: string }>(
      "select action from audit_logs where resource_id = $1",
      [ids.day],
    );
    expect(audit!.action).toBe("ptm_day.created");
  });

  it("adds teachers who work in the branch, with hours that fit at least one slot", async () => {
    const choices = await sittingChoices(handle.db, principal, ids.day!);
    expect(choices.map((c) => c.name).sort()).toEqual([
      "Counsellor",
      "English Teacher",
      "Maths Teacher",
    ]);
    const base = { dayId: ids.day!, room: "", openToAll: "" };
    expect(
      await reason(
        addSitting(handle.db, principal, {
          ...base,
          staffId: ids.far!,
          startsAt: "16:00",
          endsAt: "17:00",
        }),
      ),
    ).toBe("teacher");
    expect(
      await reason(
        addSitting(handle.db, principal, {
          ...base,
          staffId: ids.staffA!,
          startsAt: "16:00",
          endsAt: "16:05",
        }),
      ),
    ).toBe("hours");
    await addSitting(handle.db, principal, {
      ...base,
      staffId: ids.staffA!,
      startsAt: "16:00",
      endsAt: "17:00",
      room: "Room 5A",
    });
    expect(
      await reason(
        addSitting(handle.db, principal, {
          ...base,
          staffId: ids.staffA!,
          startsAt: "10:00",
          endsAt: "11:00",
        }),
      ),
    ).toBe("sitting_taken");
    await addSitting(handle.db, principal, {
      ...base,
      staffId: ids.staffB!,
      startsAt: "16:00",
      endsAt: "16:30",
    });
    await addSitting(handle.db, principal, {
      ...base,
      staffId: ids.counsellor!,
      startsAt: "16:00",
      endsAt: "16:20",
      openToAll: "on",
    });
    const day = await getPtmDay(handle.db, principal, ids.day!);
    expect(day!.sittings.map((s) => [s.teacherName, s.slots.length])).toEqual([
      ["Counsellor", 2],
      ["English Teacher", 3],
      ["Maths Teacher", 6],
    ]);
    expect(day!.sittings.find((s) => s.openToAll)!.teacherName).toBe(
      "Counsellor",
    );
  });

  it("a draft is invisible to families and to teachers; opening shows it", async () => {
    expect((await listMyMeetings(handle.db, parent1)).days).toEqual([]);
    expect(await listPtmDays(handle.db, teacherA)).toEqual([]);
    expect(await getPtmDay(handle.db, teacherA, ids.day!)).toBeNull();
    await setPtmDayStatus(handle.db, principal, {
      dayId: ids.day!,
      status: "open",
    });
    expect((await listPtmDays(handle.db, teacherA)).map((d) => d.id)).toEqual([
      ids.day,
    ]);
  });

  it("the date and slot length are fixed once the day is open", async () => {
    expect(
      await reason(
        updatePtmDay(handle.db, principal, {
          dayId: ids.day!,
          title: "Term 1 PTM",
          heldOn: shiftDay(DAY, 1),
          slotMinutes: "10",
        }),
      ),
    ).toBe("not_draft");
    await updatePtmDay(handle.db, principal, {
      dayId: ids.day!,
      title: "Term 1 parent–teacher meeting",
      heldOn: DAY,
      slotMinutes: "10",
      note: "Bring the report card.",
    });
    await expect(
      sql("update ptm_days set held_on = $2 where id = $1", [
        ids.day,
        shiftDay(DAY, 1),
      ]),
    ).rejects.toThrow(/keeps its date and slot length/);
  });
});

describe("families booking (51)", () => {
  it("a parent sees only their own child's teachers (and sittings open to all), with free times only", async () => {
    const { days } = await listMyMeetings(handle.db, parent1);
    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({
      dayId: ids.day,
      title: "Term 1 parent–teacher meeting",
      canBook: true,
      note: "Bring the report card.",
    });
    expect(days[0]!.children.map((c) => c.studentId)).toEqual([kids.s1]);
    const teachers = days[0]!.children[0]!.teachers;
    expect(teachers.map((t) => t.teacherName)).toEqual([
      "Counsellor",
      "Maths Teacher",
    ]);
    expect(teachers[1]!.freeTimes).toEqual([
      "16:00",
      "16:10",
      "16:20",
      "16:30",
      "16:40",
      "16:50",
    ]);
    const p3 = await listMyMeetings(handle.db, parent3);
    expect(p3.days[0]!.children[0]!.teachers.map((t) => t.teacherName)).toEqual(
      ["Counsellor", "English Teacher"],
    );
  });

  it("one meeting per slot, one per child and teacher, none at the same time, only the child's teachers and grid times", async () => {
    const maths = await sittingOf(ids.day!, "Maths Teacher");
    const english = await sittingOf(ids.day!, "English Teacher");
    const counsellor = await sittingOf(ids.day!, "Counsellor");
    const book = (
      ctx: AccessContext,
      sittingId: string,
      at: string,
      s: string,
    ) =>
      reason(
        bookMyMeeting(handle.db, ctx, {
          sittingId,
          startsAt: at,
          studentId: s,
        }),
      );
    expect(await book(parent1, maths, "16:10", kids.s1!)).toBe("ok");
    expect(await book(parent2, maths, "16:10", kids.s2!)).toBe("slot_taken");
    expect(await book(parent1, maths, "16:20", kids.s1!)).toBe("child_booked");
    expect(await book(parent1, counsellor, "16:10", kids.s1!)).toBe(
      "same_time",
    );
    expect(await book(parent1, english, "16:00", kids.s1!)).toBe(
      "not_teaching",
    );
    expect(await book(parent3, maths, "16:30", kids.s3!)).toBe("not_teaching");
    expect(await book(parent2, maths, "16:05", kids.s2!)).toBe("slot");
    expect(await book(parent2, maths, "17:00", kids.s2!)).toBe("slot");
    expect(await book(parent1, maths, "16:40", kids.s2!)).toBe("child");
    expect(await book(parent3, counsellor, "16:00", kids.s3!)).toBe("ok");
  });

  it("two families racing for the same slot: exactly one gets it", async () => {
    const maths = await sittingOf(ids.day!, "Maths Teacher");
    const attempt = (ctx: AccessContext, studentId: string) =>
      reason(
        bookMyMeeting(handle.db, ctx, {
          sittingId: maths,
          startsAt: "16:30",
          studentId,
        }),
      );
    const results = await Promise.all([
      attempt(parent2, kids.s2!),
      attempt(parent4, kids.s4!),
    ]);
    expect([...results].sort()).toEqual(["ok", "slot_taken"]);
    // The family that lost takes the next slot.
    const [loser, loserChild] =
      results[0] === "ok" ? [parent4, kids.s4!] : [parent2, kids.s2!];
    await bookMyMeeting(handle.db, loser, {
      sittingId: maths,
      startsAt: "16:40",
      studentId: loserChild,
    });
  });

  it("a family sees free times and its own meetings, never another family's booking", async () => {
    const p2 = await listMyMeetings(handle.db, parent2);
    const maths = p2.days[0]!.children[0]!.teachers.find(
      (t) => t.teacherName === "Maths Teacher",
    )!;
    expect(maths.freeTimes).toEqual(["16:00", "16:20", "16:50"]);
    expect(["16:30", "16:40"]).toContain(maths.booked!.time);
    expect(p2.bookings.map((b) => b.studentName)).toEqual(["Meeting Child 02"]);
    const text = JSON.stringify(p2);
    for (const other of [
      "Meeting Child 01",
      "Meeting Child 03",
      "Meeting Child 04",
    ])
      expect(text).not.toContain(other);
  });

  it("a parent cancels their own meeting before the day, never someone else's", async () => {
    const p1 = await listMyMeetings(handle.db, parent1);
    const mine = p1.bookings.find((b) => b.teacherName === "Maths Teacher")!;
    expect(mine.canCancel).toBe(true);
    expect(
      await reason(cancelMyMeeting(handle.db, parent3, mine.bookingId)),
    ).toBe("not_found");
    await cancelMyMeeting(handle.db, parent1, mine.bookingId);
    expect(
      await reason(cancelMyMeeting(handle.db, parent1, mine.bookingId)),
    ).toBe("not_found");
    const maths = await sittingOf(ids.day!, "Maths Teacher");
    await bookMyMeeting(handle.db, parent1, {
      sittingId: maths,
      startsAt: "16:10",
      studentId: kids.s1!,
    });
    await expect(
      sql(
        "update ptm_bookings set status = 'booked', cancelled_at = null, cancelled_by_user_id = null where id = $1",
        [mine.bookingId],
      ),
    ).rejects.toThrow(/cancelled booking is final/);
  });
});

describe("teachers and staff (51)", () => {
  it("a teacher sees only their own sitting and meetings", async () => {
    const a = await getPtmDay(handle.db, teacherA, ids.day!);
    expect(a!.manage).toBe(false);
    expect(a!.sittings.map((s) => s.teacherName)).toEqual(["Maths Teacher"]);
    expect(
      a!.sittings[0]!.slots.filter((s) => s.booking).map((s) => s.time),
    ).toEqual(["16:10", "16:30", "16:40"]);
    const b = await getPtmDay(handle.db, teacherB, ids.day!);
    expect(b!.sittings.map((s) => s.teacherName)).toEqual(["English Teacher"]);
  });

  it("hours that leave out a booked meeting are refused; a sitting with bookings cannot be removed", async () => {
    const maths = await sittingOf(ids.day!, "Maths Teacher");
    expect(
      await reason(
        updateSitting(handle.db, principal, {
          sittingId: maths,
          startsAt: "16:20",
          endsAt: "17:00",
          openToAll: "",
        }),
      ),
    ).toBe("hours");
    await expect(
      sql("update ptm_sittings set starts_at = '16:20' where id = $1", [maths]),
    ).rejects.toThrow(/leave out a booked meeting/);
    await updateSitting(handle.db, principal, {
      sittingId: maths,
      startsAt: "16:00",
      endsAt: "17:30",
      room: "Room 5A",
      openToAll: "",
    });
    expect(await reason(removeSitting(handle.db, principal, maths))).toBe(
      "has_bookings",
    );
    const english = await sittingOf(ids.day!, "English Teacher");
    await removeSitting(handle.db, principal, english);
    expect(await getPtmDay(handle.db, teacherB, ids.day!)).toBeNull();
  });

  it("outcomes wait for the meeting day; another teacher cannot record one", async () => {
    const a = await getPtmDay(handle.db, teacherA, ids.day!);
    const bookingId = a!.sittings[0]!.slots.find((s) => s.booking)!.booking!.id;
    expect(
      await reason(
        recordMeetingOutcome(handle.db, teacherA, {
          bookingId,
          outcome: "attended",
        }),
      ),
    ).toBe("not_yet");
    expect(
      await reason(
        recordMeetingOutcome(handle.db, teacherB, {
          bookingId,
          outcome: "attended",
        }),
      ),
    ).toBe("not_found");
  });

  it("closing stops portal booking; staff can still book for a family and cancel for them", async () => {
    await setPtmDayStatus(handle.db, principal, {
      dayId: ids.day!,
      status: "closed",
    });
    const maths = await sittingOf(ids.day!, "Maths Teacher");
    const p2 = await listMyMeetings(handle.db, parent2);
    expect(p2.days[0]!.canBook).toBe(false);
    expect(p2.bookings[0]!.canCancel).toBe(false);
    expect(
      await reason(
        cancelMyMeeting(handle.db, parent2, p2.bookings[0]!.bookingId),
      ),
    ).toBe("closed");
    expect(
      await reason(
        bookMyMeeting(handle.db, parent2, {
          sittingId: maths,
          startsAt: "16:50",
          studentId: kids.s2!,
        }),
      ),
    ).toBe("closed");
    const counsellor = await sittingOf(ids.day!, "Counsellor");
    const { id } = await bookForFamily(handle.db, principal, {
      sittingId: counsellor,
      startsAt: "16:10",
      studentId: kids.s2!,
    });
    const [row] = await sql<{
      from_portal: boolean;
      guardian_id: string | null;
    }>("select from_portal, guardian_id from ptm_bookings where id = $1", [id]);
    expect(row).toEqual({ from_portal: false, guardian_id: null });
    expect(
      await reason(cancelBookingForFamily(handle.db, coordinatorSouth, id)),
    ).toBe("not_found");
    await cancelBookingForFamily(handle.db, principal, id);
  });
});

describe("the meeting day itself (51)", () => {
  it("families cannot book on the day; the teacher records outcomes with a note families never see", async () => {
    const { id: today } = await createPtmDay(handle.db, principal, {
      branchId: ids.north!,
      title: "Today's PTM",
      heldOn: TODAY,
      slotMinutes: "15",
    });
    await addSitting(handle.db, principal, {
      dayId: today,
      staffId: ids.staffA!,
      startsAt: "10:00",
      endsAt: "11:00",
      openToAll: "",
    });
    await setPtmDayStatus(handle.db, principal, {
      dayId: today,
      status: "open",
    });
    const maths = await sittingOf(today, "Maths Teacher");
    const p1 = await listMyMeetings(handle.db, parent1);
    expect(p1.days.find((d) => d.dayId === today)!.canBook).toBe(false);
    expect(
      await reason(
        bookMyMeeting(handle.db, parent1, {
          sittingId: maths,
          startsAt: "10:00",
          studentId: kids.s1!,
        }),
      ),
    ).toBe("too_late");
    const { id } = await bookForFamily(handle.db, principal, {
      sittingId: maths,
      startsAt: "10:15",
      studentId: kids.s1!,
    });
    await recordMeetingOutcome(handle.db, teacherA, {
      bookingId: id,
      outcome: "attended",
      note: "Needs practice with fractions; family will check homework daily.",
    });
    await recordMeetingOutcome(handle.db, teacherA, {
      bookingId: id,
      outcome: "no_show",
    });
    await recordMeetingOutcome(handle.db, principal, {
      bookingId: id,
      outcome: "attended",
      note: "Came late; met after all.",
    });
    const view = await getPtmDay(handle.db, teacherA, today);
    expect(view!.sittings[0]!.slots[1]!.booking).toMatchObject({
      status: "attended",
      outcomeNote: "Came late; met after all.",
    });
    const family = await listMyMeetings(handle.db, parent1);
    expect(JSON.stringify(family)).not.toContain("Came late");
    expect(family.bookings.find((b) => b.bookingId === id)!.status).toBe(
      "attended",
    );
    await expect(
      sql(
        "update ptm_bookings set status = 'booked', outcome_at = null, outcome_by_user_id = null, outcome_note = null where id = $1",
        [id],
      ),
    ).rejects.toThrow(/keeps its outcome/);
    const audits = await sql<{ new_values: unknown }>(
      "select new_values from audit_logs where resource_id = $1 and action = 'ptm_booking.outcome'",
      [id],
    );
    expect(audits).toHaveLength(3);
    expect(JSON.stringify(audits)).not.toContain("fractions");
  });
});

describe("cancelling and guards (51)", () => {
  it("a cancelled day is final, shown to families as cancelled, and takes no bookings", async () => {
    await setPtmDayStatus(handle.db, principal, {
      dayId: ids.day!,
      status: "cancelled",
    });
    expect(
      await reason(
        setPtmDayStatus(handle.db, principal, {
          dayId: ids.day!,
          status: "open",
        }),
      ),
    ).toBe("cancelled");
    const p2 = await listMyMeetings(handle.db, parent2);
    const d = p2.days.find((x) => x.dayId === ids.day)!;
    expect(d).toMatchObject({ status: "cancelled", canBook: false });
    const maths = await sittingOf(ids.day!, "Maths Teacher");
    expect(
      await reason(
        bookForFamily(handle.db, principal, {
          sittingId: maths,
          startsAt: "16:50",
          studentId: kids.s2!,
        }),
      ),
    ).toBe("cancelled");
    await expect(
      sql("update ptm_days set status = 'open' where id = $1", [ids.day]),
    ).rejects.toThrow(/cannot move from cancelled/);
  });

  it("the database never deletes days or bookings, keeps who and when, and refuses off-grid times", async () => {
    const [b] = await sql<{ id: string; sitting_id: string }>(
      "select id, sitting_id from ptm_bookings where student_id <> $1 limit 1",
      [kids.s3],
    );
    await expect(
      sql("delete from ptm_bookings where id = $1", [b!.id]),
    ).rejects.toThrow(/never deleted/);
    await expect(
      sql("update ptm_bookings set student_id = $2 where id = $1", [
        b!.id,
        kids.s3,
      ]),
    ).rejects.toThrow(/keeps its teacher, time, child/);
    await expect(
      sql("delete from ptm_days where id = $1", [ids.day]),
    ).rejects.toThrow(/never deleted/);
    const { id: draft } = await createPtmDay(handle.db, principal, {
      branchId: ids.north!,
      title: "Guard check",
      heldOn: DAY,
      slotMinutes: "20",
    });
    await addSitting(handle.db, principal, {
      dayId: draft,
      staffId: ids.staffB!,
      startsAt: "09:00",
      endsAt: "10:00",
      openToAll: "",
    });
    const english = await sittingOf(draft, "English Teacher");
    const insert = (at: string) =>
      sql(
        "insert into ptm_bookings (tenant_id, sitting_id, starts_at, student_id, from_portal, booked_by_user_id) values ($1, $2, $3, $4, false, $5)",
        [ids.alpha, english, at, kids.s3, principal.userId],
      );
    await expect(insert("09:00")).rejects.toThrow(/not taking bookings/);
    await setPtmDayStatus(handle.db, principal, {
      dayId: draft,
      status: "open",
    });
    await expect(insert("09:10")).rejects.toThrow(/not one of the teacher/);
    await expect(insert("09:40")).resolves.toBeDefined();
    await expect(insert("10:00")).rejects.toThrow(/not one of the teacher/);
  });

  it("another institute sees nothing; a parent and a teacher cannot manage", async () => {
    expect(await getPtmDay(handle.db, ownerBeta, ids.day!)).toBeNull();
    expect(await listPtmDays(handle.db, ownerBeta)).toEqual([]);
    expect(await reason(listPtmDays(handle.db, parent1))).toBe("denied");
    expect(
      await reason(
        setPtmDayStatus(handle.db, teacherA, {
          dayId: ids.day!,
          status: "closed",
        }),
      ),
    ).toBe("denied");
    expect(
      await reason(
        bookForFamily(handle.db, teacherA, {
          sittingId: await sittingOf(ids.day!, "Maths Teacher"),
          startsAt: "16:50",
          studentId: kids.s2!,
        }),
      ),
    ).toBe("denied");
  });
});
