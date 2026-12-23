import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { offEmail } from "@/integrations/email/types";
import { MockWhatsApp } from "@/integrations/whatsapp/mock";
import { runJobs } from "@/jobs/runner";
import { placeEnrollmentInSection } from "@/modules/academics-school";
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
import { saveGuardianNotificationPreferences } from "@/modules/communications/preferences";
import { computeMeasure } from "@/modules/education/impact";
import {
  confirmParentUpdate,
  createParentUpdate,
  editParentUpdate,
  getParentUpdate,
  ParentUpdateError,
  parentUpdateReview,
  saveTypeSetting,
  sendParentUpdate,
  withdrawParentUpdate,
} from "@/modules/education/parent-updates";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  grantMembershipUnchecked,
} from "@/modules/identity-access/membership-store";
import type { AccessContext } from "@/modules/identity-access/policy";
import { parentUpdateHandler } from "@/modules/notifications/parent-update-job";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import { myParentUpdates, setMyUpdateOptOut } from "@/modules/parent-portal";
import { createGuardian } from "@/modules/students/guardians";
import { linkGuardian, verifyLink } from "@/modules/students/links";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 73 (ADR-0078): parent updates. Nothing is sent without teacher-confirmed content; the wording check refuses
 * comparisons and labels; a guardian who opted out of a type is skipped, and so is one within the frequency cap; sending
 * goes through the outbox; one family never sees another's update; the review and the evaluation use recorded numbers.
 */
let w: EducationWorld;
let parentA: AccessContext;
let parentB: AccessContext;
const db = () => w.handle.db;
const script = { userId: null, source: "script" as const };
const noon = () => new Date(`${w.today}T06:30:00Z`); // noon in India, outside quiet hours

const login = async (email: string, roleKey: string) => {
  const [user] = await w.sql<{ id: string }>(
    "insert into users (name, email) values ($1, $1) returning id",
    [email],
  );
  await grantMembershipUnchecked(
    db(),
    { tenantId: w.ids.alpha!, userId: user!.id },
    script,
  );
  await assignRoleUnchecked(
    db(),
    { tenantId: w.ids.alpha!, userId: user!.id, roleKey },
    script,
  );
  const result = await resolveAccess(db(), {
    userId: user!.id,
    tenantId: w.ids.alpha!,
  });
  if (!result.ok) throw new Error("no access");
  return result.context;
};

async function addStudent(name: string, sectionKey: string) {
  const { id: application } = await createApplication(db(), w.ctx.owner, {
    applicantName: name,
    dateOfBirth: "2015-03-02",
    guardianName: `Guardian ${name.split(" ")[1]}`,
    guardianPhone: "90000 54321",
  });
  await confirmNewStudent(db(), w.ctx.owner, application);
  await selectBranchProgram(db(), w.ctx.owner, application, w.ids.pNorth!);
  await submitApplication(db(), w.ctx.owner, application);
  await approveApplication(db(), w.ctx.owner, application);
  const { enrollmentId } = await activateApplication(
    db(),
    w.ctx.owner,
    application,
  );
  await placeEnrollmentInSection(db(), w.ctx.owner, {
    enrollmentId,
    sectionId: w.ids[sectionKey]!,
  });
  return enrollmentId;
}

const studentOf = async (enrollmentId: string) =>
  (
    await w.sql<{ student_id: string }>(
      "select student_id from student_enrollments where id = $1",
      [enrollmentId],
    )
  )[0]!.student_id;

async function family(studentId: string, email: string, phone: string) {
  const { id: guardianId } = await createGuardian(db(), w.ctx.owner, {
    fullName: `Parent ${email.split("@")[0]}`,
    phone,
  });
  const { id: linkId } = await linkGuardian(db(), w.ctx.owner, {
    studentId,
    guardianId,
    details: {
      relationshipType: "mother",
      isPrimaryContact: true,
      mayReceiveMessages: true,
      permittedAccess: ["homework"],
    },
  });
  await verifyLink(db(), w.ctx.owner, linkId, "in_person");
  await saveGuardianNotificationPreferences(
    db(),
    { tenantId: w.ids.alpha!, guardianId, actorUserId: w.ctx.owner.userId },
    {
      whatsappOptIn: true,
      smsOptIn: false,
      emailOptIn: false,
      noticesEnabled: true,
      attendanceEnabled: true,
      feesEnabled: true,
      quietHoursStart: "21:00",
      quietHoursEnd: "07:00",
    },
  );
  const context = await login(email, "parent");
  await w.sql("update guardians set membership_id = $1 where id = $2", [
    context.membershipId,
    guardianId,
  ]);
  return { guardianId, context };
}

const draft = (ctx: AccessContext, studentKey: string, body: string) =>
  createParentUpdate(db(), ctx, {
    studentId: w.ids[studentKey]!,
    type: "progress",
    body,
    howToHelp: "Fold a roti into halves and quarters together.",
  });

beforeAll(async () => {
  w = await educationWorld("p73");
  w.ids.studentA = await studentOf(w.ids.enrollmentA!);
  w.ids.enrollmentB = await addStudent("Bilal Qureshi", "sec5A");
  w.ids.enrollment5B = await addStudent("Dev Sharma", "sec5B");
  w.ids.studentB = await studentOf(w.ids.enrollmentB);
  w.ids.student5B = await studentOf(w.ids.enrollment5B);
  const a = await family(w.ids.studentA, "aarav.p@example.in", "98765 43210");
  const b = await family(w.ids.studentB, "bilal.p@example.in", "98765 43211");
  const d = await family(w.ids.student5B, "dev.p@example.in", "98765 43212");
  w.ids.guardianA = a.guardianId;
  w.ids.guardianB = b.guardianId;
  w.ids.guardian5B = d.guardianId;
  parentA = a.context;
  parentB = b.context;
  await w.sql(
    "insert into message_templates (tenant_id, event, channel, language, provider_template) values ($1, 'parent_update', 'whatsapp', 'hi', 'parent_update')",
    [w.ids.alpha],
  );
}, 300_000);
afterAll(async () => {
  await w?.close();
});

describe("Phase 73: parent updates", () => {
  it("is off until the owner switches it on", async () => {
    await expect(
      draft(w.ctx.teacherA, "studentA", "Aarav explained equal fractions."),
    ).rejects.toBeInstanceOf(FeatureOffError);
    expect(await myParentUpdates(db(), parentA)).toBeNull();
    await w.enable("students.history", "education.parent_updates");
  });

  it("only staff who follow the child may write; comparisons and labels are refused", async () => {
    for (const ctx of [w.ctx.teacherB, w.ctx.teacherC, w.ctx.accountant])
      await expect(
        draft(ctx, "studentA", "Aarav explained equal fractions."),
      ).rejects.toBeInstanceOf(ParentUpdateError);
    await expect(
      createParentUpdate(db(), w.ctx.ownerBeta, {
        studentId: w.ids.studentA!,
        type: "progress",
        body: "x",
      }),
    ).rejects.toThrow(); // another institute: switched off there, and the student is not theirs
    await expect(
      draft(w.ctx.teacherA, "studentA", "Aarav ranked second in the class."),
    ).rejects.toThrow(/compare/);
    await expect(
      draft(w.ctx.teacherA, "studentA", "Aarav is a slow learner."),
    ).rejects.toThrow(/label/);
  });

  it("nothing is sent before a teacher confirms; a confirmed update never changes", async () => {
    const { id } = await draft(
      w.ctx.teacherA,
      "studentA",
      "Aarav explained equal fractions with paper strips.",
    );
    w.ids.updateA = id;
    await expect(sendParentUpdate(db(), w.ctx.teacherA, id)).rejects.toThrow(
      /Confirm/,
    );
    await expect(
      w.sql(
        `insert into parent_communication_records (tenant_id, update_id, student_id, guardian_id, type, channel, status, skip_reason, queued_by_user_id)
         values ($1, $2, $3, $4, 'progress', 'whatsapp', 'skipped', 'test', $5)`,
        [
          w.ids.alpha,
          id,
          w.ids.studentA,
          w.ids.guardianA,
          w.ctx.teacherA.userId,
        ],
      ),
    ).rejects.toThrow(/confirmed/);
    await editParentUpdate(db(), w.ctx.teacherA, id, {
      body: "Aarav explained equal fractions to the class with paper strips, without help.",
      howToHelp: "Fold a roti into halves and quarters together.",
    });
    await confirmParentUpdate(db(), w.ctx.teacherA, id);
    await expect(
      editParentUpdate(db(), w.ctx.teacherA, id, { body: "changed" }),
    ).rejects.toThrow(/cannot be changed/);
    await expect(
      w.sql("update parent_updates set body = 'x' where id = $1", [id]),
    ).rejects.toThrow(/only withdrawn/);
    await expect(
      w.sql("delete from parent_updates where id = $1", [id]),
    ).rejects.toThrow(/withdrawn, not deleted/);
  });

  it("sends only types the institute chose, through the outbox, once per guardian and channel", async () => {
    await expect(
      sendParentUpdate(db(), w.ctx.teacherA, w.ids.updateA!, noon()),
    ).rejects.toThrow(/does not send this type/);
    await expect(
      saveTypeSetting(db(), w.ctx.teacherA, {
        type: "progress",
        enabled: true,
        minDaysBetween: 14,
        language: "en",
      }),
    ).rejects.toBeInstanceOf(ParentUpdateError);
    await saveTypeSetting(db(), w.ctx.owner, {
      type: "progress",
      enabled: true,
      minDaysBetween: 14,
      language: "en",
    });
    // Email is off for the institute: nothing is recorded for it. WhatsApp: one queued job.
    expect(
      await sendParentUpdate(db(), w.ctx.teacherA, w.ids.updateA!, noon()),
    ).toEqual({ queued: 1, skipped: 0, already: 0 });
    expect(
      await sendParentUpdate(db(), w.ctx.teacherA, w.ids.updateA!, noon()),
    ).toEqual({ queued: 0, skipped: 0, already: 1 });
    const jobs = await w.sql<{ n: number }>(
      "select count(*)::int as n from notification_jobs where event = 'parent_update'",
    );
    expect(jobs[0]!.n).toBe(1);

    const mock = new MockWhatsApp();
    await runJobs(db(), {
      "parent_update.whatsapp": parentUpdateHandler(
        { whatsapp: mock, email: offEmail },
        noon,
      ),
    });
    expect(mock.sent).toHaveLength(1);
    expect(mock.sent[0]!.template).toBe("parent_update");
    const words = JSON.stringify(mock.sent[0]!.parameters);
    expect(words).toContain("paper strips");
    expect(words).not.toMatch(/Bilal|Dev|rank|average/);
  });

  it("the frequency cap and a guardian's opt-out of a type are skipped with the reason", async () => {
    const { id: second } = await draft(
      w.ctx.teacherA,
      "studentA",
      "Aarav now checks his answers by drawing them.",
    );
    await confirmParentUpdate(db(), w.ctx.teacherA, second);
    expect(
      await sendParentUpdate(db(), w.ctx.teacherA, second, noon()),
    ).toEqual({ queued: 0, skipped: 1, already: 0 });

    await setMyUpdateOptOut(db(), parentB, "progress", true);
    const { id: forB } = await draft(
      w.ctx.teacherA,
      "studentB",
      "Bilal asked good questions about decimals.",
    );
    await confirmParentUpdate(db(), w.ctx.teacherA, forB);
    expect(await sendParentUpdate(db(), w.ctx.teacherA, forB, noon())).toEqual({
      queued: 0,
      skipped: 1,
      already: 0,
    });
    const detail = await getParentUpdate(db(), w.ctx.teacherA, forB);
    expect(detail!.records).toMatchObject([
      { status: "skipped", skipReason: "type_opted_out" },
    ]);
    const capped = await getParentUpdate(db(), w.ctx.teacherA, second);
    expect(capped!.records).toMatchObject([
      { status: "skipped", skipReason: "frequency_cap" },
    ]);
    await expect(
      w.sql("delete from parent_communication_records where tenant_id = $1", [
        w.ids.alpha,
      ]),
    ).rejects.toThrow(/never changed/);
  });

  it("a withdrawn update is not sent even when its job was queued", async () => {
    const { id } = await draft(
      w.ctx.teacherB,
      "student5B",
      "Dev measured the classroom with a metre stick.",
    );
    await confirmParentUpdate(db(), w.ctx.teacherB, id);
    expect(await sendParentUpdate(db(), w.ctx.teacherB, id, noon())).toEqual({
      queued: 1,
      skipped: 0,
      already: 0,
    });
    await withdrawParentUpdate(db(), w.ctx.teacherB, id, "Wrong child's work");
    const mock = new MockWhatsApp();
    await runJobs(db(), {
      "parent_update.whatsapp": parentUpdateHandler(
        { whatsapp: mock, email: offEmail },
        noon,
      ),
    });
    expect(mock.sent).toHaveLength(0);
    const [job] = await w.sql<{ code: string }>(
      `select j.last_error_code as code from notification_jobs j
       join parent_communication_records r on r.job_id = j.id where r.update_id = $1`,
      [id],
    );
    expect(job!.code).toBe("withdrawn");
  });

  it("a family sees only its own children's confirmed updates", async () => {
    const a = await myParentUpdates(db(), parentA);
    expect(a!.updates.map((u) => u.child)).toEqual([
      "Aarav Kumarswamy",
      "Aarav Kumarswamy",
    ]);
    const b = await myParentUpdates(db(), parentB);
    expect(b!.updates.map((u) => u.child)).toEqual(["Bilal Qureshi"]);
    expect(b!.optedOut).toEqual(["progress"]);
    await setMyUpdateOptOut(db(), parentB, "progress", false);
    expect((await myParentUpdates(db(), parentB))!.optedOut).toEqual([]);
  });

  it("the monthly review and the evaluation use recorded numbers only", async () => {
    expect(
      await parentUpdateReview(db(), w.ctx.teacherA, w.today.slice(0, 7)),
    ).toBeNull();
    const review = await parentUpdateReview(
      db(),
      w.ctx.owner,
      w.today.slice(0, 7),
    );
    expect(review!.types.find((t) => t.type === "progress")).toMatchObject({
      enabled: true,
      confirmed: 4,
      withdrawn: 1,
      queued: 2,
      skipped: { frequency_cap: 1, type_opted_out: 1 },
      optedOut: 0,
    });
    expect(review!.mostToOneGuardian).toBe(1);
    expect(review!.guardians.consent).toBeGreaterThanOrEqual(3);

    const delivered = await computeMeasure(
      db(),
      w.ids.alpha!,
      "00000000-0000-4000-8000-000000000000",
      "parent_update_delivered_share",
      "follow_up",
      [`section:${w.ids.sec5A}`],
      { from: w.today, to: w.today },
    );
    // One queued update in 5A: below the minimum sample, so no number is invented.
    expect(delivered).toEqual({
      value: null,
      sampleSize: 1,
      missingReason: "too_few",
    });
    const support = await computeMeasure(
      db(),
      w.ids.alpha!,
      "00000000-0000-4000-8000-000000000000",
      "support_improved_share",
      "follow_up",
      [`section:${w.ids.sec5A}`],
      { from: w.today, to: w.today },
    );
    expect(support).toEqual({
      value: null,
      sampleSize: 0,
      missingReason: "no_data",
    });
  });
});
