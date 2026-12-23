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
import { shiftDay } from "@/modules/attendance";
import { saveGuardianNotificationPreferences } from "@/modules/communications/preferences";
import { recordObservation } from "@/modules/education/insights";
import {
  cancelIntervention,
  completeIntervention,
  correctIntervention,
  countOverdueFollowUps,
  createIntervention,
  getHomeTips,
  getIntervention,
  InterventionInputError,
  InterventionNotFoundError,
  InterventionStateError,
  listInterventions,
  meetingTalkingPoints,
  raiseOverdueFollowUpTasks,
  recordFollowUp,
  saveHomeTip,
} from "@/modules/education/interventions";
import {
  queueWeeklyLearningNotes,
  weekStartOf,
} from "@/modules/education/learning-notes";
import { confirmLessonRecord, recordLesson } from "@/modules/education/lessons";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  grantMembershipUnchecked,
} from "@/modules/identity-access/membership-store";
import {
  AccessDeniedError,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  addSitting,
  bookForFamily,
  createPtmDay,
  setPtmDayStatus,
} from "@/modules/meetings/days";
import { recordOptOut } from "@/modules/notifications";
import { learningNoteHandler } from "@/modules/notifications/learning-note-job";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import { getMyChildWeekLearning } from "@/modules/parent-portal";
import { createGuardian } from "@/modules/students/guardians";
import { linkGuardian, verifyLink } from "@/modules/students/links";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 64 (ADR-0069): interventions and parent partnership. History is kept after every correction; a follow-up links
 * to evidence recorded since; an overdue follow-up is counted and becomes one task; talking points are staff only; the
 * weekly note goes through the outbox once per guardian and week, skips opted-out guardians, and never shows another
 * family's child.
 */
let w: EducationWorld;
let parentA: AccessContext;
let parentB: AccessContext;
const key5A = () => `section:${w.ids.sec5A}`;
const db = () => w.handle.db;
const script = { userId: null, source: "script" as const };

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

async function family(
  studentId: string,
  email: string,
  phone: string,
): Promise<{ guardianId: string; context: AccessContext }> {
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

beforeAll(async () => {
  w = await educationWorld("p64");
  await w.enable(
    "education.lessons",
    "education.concepts",
    "education.activities",
    "education.practice",
    "education.insights",
    "education.interventions",
  );
  const { id } = await recordLesson(db(), w.ctx.teacherA, {
    groupKey: key5A(),
    subjectId: w.ids.maths!,
    taughtOn: w.today,
    note: "Equivalent fractions with paper strips",
    language: "en",
    concepts: ["Equivalent fractions"],
  });
  await confirmLessonRecord(db(), w.ctx.teacherA, id);
  const [concept] = await w.sql<{ id: string }>(
    "select id from concepts where tenant_id = $1",
    [w.ids.alpha],
  );
  w.ids.concept = concept!.id;
  w.ids.enrollmentB = await addStudent("Bilal Qureshi", "sec5A");
  w.ids.enrollment5B = await addStudent("Dev Sharma", "sec5B");
  w.ids.studentA = await studentOf(w.ids.enrollmentA!);
  w.ids.studentB = await studentOf(w.ids.enrollmentB);
  w.ids.student5B = await studentOf(w.ids.enrollment5B);
  const a = await family(
    w.ids.studentA,
    "aarav.parent@example.in",
    "98765 43210",
  );
  const b = await family(
    w.ids.studentB,
    "bilal.parent@example.in",
    "98765 43211",
  );
  const d = await family(
    w.ids.student5B,
    "dev.parent@example.in",
    "98765 43212",
  );
  w.ids.guardianA = a.guardianId;
  w.ids.guardianB = b.guardianId;
  w.ids.guardian5B = d.guardianId;
  parentA = a.context;
  parentB = b.context;
  await w.sql(
    "insert into message_templates (tenant_id, event, channel, language, provider_template) values ($1, 'learning_note', 'whatsapp', 'hi', 'learning_note')",
    [w.ids.alpha],
  );
}, 300_000);
afterAll(async () => {
  await w?.close();
});

describe("Phase 64: interventions", () => {
  it("plans, completes and corrects an intervention, keeping every earlier version", async () => {
    const { id } = await createIntervention(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      conceptId: w.ids.concept!,
      action: "small_group",
      plan: "Ten minutes with paper strips before lunch",
      plannedOn: w.today,
      enrollmentIds: [w.ids.enrollmentB!],
    });
    w.ids.intervention = id;
    await completeIntervention(db(), w.ctx.teacherA, id, {
      doneOn: w.today,
      outcomeNote: "Folded strips together; Bilal explained halves",
      followUpOn: shiftDay(w.today, 7),
    });
    await correctIntervention(db(), w.ctx.teacherA, id, {
      action: "small_group",
      plan: "Fifteen minutes with paper strips before lunch",
      plannedOn: w.today,
      followUpOn: shiftDay(w.today, 7),
      outcomeNote:
        "Folded strips together; Bilal explained halves and quarters",
      reason: "It ran longer than planned",
    });
    const detail = await getIntervention(db(), w.ctx.teacherA, id);
    expect(detail).toMatchObject({
      version: 3,
      status: "done",
      plan: "Fifteen minutes with paper strips before lunch",
      changeReason: "It ran longer than planned",
      children: [{ fullName: "Bilal Qureshi" }],
    });
    expect(detail!.versions.map((v) => [v.version, v.status, v.plan])).toEqual([
      [2, "done", "Ten minutes with paper strips before lunch"],
      [1, "planned", "Ten minutes with paper strips before lunch"],
    ]);
    // A correction needs a reason; a cancelled or done one cannot be cancelled.
    await expect(
      correctIntervention(db(), w.ctx.teacherA, id, {
        action: "reteach",
        plan: "x",
        plannedOn: w.today,
        reason: "",
      }),
    ).rejects.toBeInstanceOf(InterventionInputError);
    await expect(
      cancelIntervention(db(), w.ctx.teacherA, id, "No longer needed"),
    ).rejects.toBeInstanceOf(InterventionStateError);
    // The database keeps the history whatever the code does.
    await expect(
      w.sql("delete from intervention_records where id = $1", [id]),
    ).rejects.toThrow(/interventions are kept/);
    await expect(
      w.sql(
        "update intervention_records set concept_id = concept_id, section_id = $2, version = version + 1 where id = $1",
        [id, w.ids.sec5B],
      ),
    ).rejects.toThrow(/cannot change/);
    await expect(
      w.sql(
        "update intervention_versions set snapshot = '{}'::jsonb where intervention_id = $1",
        [id],
      ),
    ).rejects.toThrow(/kept as they were/);
    await expect(
      w.sql("delete from intervention_students where intervention_id = $1", [
        id,
      ]),
    ).rejects.toThrow(/cannot change/);
  });

  it("is refused to another class's teacher, a teacher with no classes, the accountant and another institute", async () => {
    const input = {
      groupKey: key5A(),
      conceptId: w.ids.concept!,
      action: "reteach" as const,
      plan: "Reteach with number lines",
      plannedOn: w.today,
    };
    await expect(
      createIntervention(db(), w.ctx.teacherB, input),
    ).rejects.toBeInstanceOf(InterventionNotFoundError);
    await expect(
      createIntervention(db(), w.ctx.teacherC, input),
    ).rejects.toBeInstanceOf(InterventionNotFoundError);
    await expect(
      createIntervention(db(), w.ctx.coordinatorSouth, input),
    ).rejects.toBeInstanceOf(InterventionNotFoundError);
    await expect(
      createIntervention(db(), w.ctx.accountant, input),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      createIntervention(db(), w.ctx.ownerBeta, input),
    ).rejects.toBeInstanceOf(FeatureOffError);
    expect(
      await getIntervention(db(), w.ctx.teacherB, w.ids.intervention!),
    ).toBeNull();
    expect(await listInterventions(db(), w.ctx.teacherB)).toEqual([]);
    // A child from another class cannot be put in this class's intervention.
    await expect(
      createIntervention(db(), w.ctx.teacherA, {
        ...input,
        enrollmentIds: [w.ids.enrollment5B!],
      }),
    ).rejects.toBeInstanceOf(InterventionNotFoundError);
    // The coordinator of the branch (syllabus management) may.
    await createIntervention(db(), w.ctx.coordinator, input);
  });

  it("a follow-up links the evidence recorded since the intervention was done", async () => {
    await recordObservation(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      enrollmentId: w.ids.enrollmentB!,
      conceptId: w.ids.concept!,
      observedOn: w.today,
      note: "Showed 2/4 = 1/2 with strips without help",
      result: "understood",
    });
    const before = await getIntervention(
      db(),
      w.ctx.teacherA,
      w.ids.intervention!,
    );
    expect(before!.evidence.map((e) => [e.childName, e.result])).toEqual([
      ["Bilal Qureshi", "understood"],
    ]);
    expect(
      await recordFollowUp(db(), w.ctx.teacherA, w.ids.intervention!, {
        note: "Bilal now explains equal fractions",
      }),
    ).toEqual({ evidence: 1 });
    const after = await getIntervention(
      db(),
      w.ctx.teacherA,
      w.ids.intervention!,
    );
    expect(after).toMatchObject({
      followUpNote: "Bilal now explains equal fractions",
      version: 4,
    });
    expect(after!.evidence).toHaveLength(1);
    await expect(
      recordFollowUp(db(), w.ctx.teacherA, w.ids.intervention!, {
        note: "again",
      }),
    ).rejects.toBeInstanceOf(InterventionStateError);
  });

  it("an overdue follow-up is counted and becomes exactly one task, closed by the follow-up", async () => {
    const { id } = await createIntervention(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      conceptId: w.ids.concept!,
      action: "extra_practice",
      plan: "Extra worksheet at home",
      plannedOn: shiftDay(w.today, -10),
      enrollmentIds: [w.ids.enrollmentA!],
    });
    await completeIntervention(db(), w.ctx.teacherA, id, {
      doneOn: shiftDay(w.today, -9),
      followUpOn: shiftDay(w.today, -2),
    });
    expect(await countOverdueFollowUps(db(), w.ctx.teacherA)).toBe(1);
    expect(await countOverdueFollowUps(db(), w.ctx.teacherB)).toBe(0);
    expect(await countOverdueFollowUps(db(), w.ctx.accountant)).toBeNull();
    expect((await listInterventions(db(), w.ctx.teacherA))[0]).toMatchObject({
      id,
      overdue: true,
    });
    expect(await raiseOverdueFollowUpTasks(db())).toBe(1);
    expect(await raiseOverdueFollowUpTasks(db())).toBe(0);
    const [task] = await w.sql<{
      status: string;
      assignee_membership_id: string;
      resource_id: string;
      due_on: string;
    }>(
      "select t.status, t.assignee_membership_id, t.resource_id, t.due_on::text from tasks t join intervention_records r on r.task_id = t.id where r.id = $1",
      [id],
    );
    expect(task).toMatchObject({
      status: "open",
      assignee_membership_id: w.ctx.teacherA.membershipId,
      resource_id: w.ids.studentA,
      due_on: shiftDay(w.today, -2),
    });
    await recordFollowUp(db(), w.ctx.teacherA, id, {
      note: "Worksheet came back done; checking again in class",
    });
    const [closed] = await w.sql<{ status: string }>(
      "select t.status from tasks t join intervention_records r on r.task_id = t.id where r.id = $1",
      [id],
    );
    expect(closed!.status).toBe("closed");
    expect(await countOverdueFollowUps(db(), w.ctx.teacherA)).toBe(0);
  });
});

describe("Phase 64: meeting talking points (staff only)", () => {
  it("shows the sitting teacher the evidence-based points for the child; not another teacher or a parent", async () => {
    const { id: dayId } = await createPtmDay(db(), w.ctx.owner, {
      branchId: w.ids.north!,
      title: "Term meeting",
      heldOn: shiftDay(w.today, 1),
      slotMinutes: 10,
    });
    const { id: sittingId } = await addSitting(db(), w.ctx.owner, {
      dayId,
      staffId: w.ids.staffA!,
      startsAt: "10:00",
      endsAt: "11:00",
      openToAll: false,
    });
    await setPtmDayStatus(db(), w.ctx.owner, { dayId, status: "open" });
    const { id: bookingId } = await bookForFamily(db(), w.ctx.owner, {
      sittingId,
      startsAt: "10:00",
      studentId: w.ids.studentB!,
    });
    const points = await meetingTalkingPoints(db(), w.ctx.teacherA, bookingId);
    expect(points).toMatchObject({
      studentName: "Bilal Qureshi",
      nothingVisible: false,
      interventions: [
        {
          concept: "Equivalent fractions",
          action: "small_group",
          followUp: "Bilal now explains equal fractions",
        },
      ],
      observations: [{ note: "Showed 2/4 = 1/2 with strips without help" }],
    });
    expect(
      await meetingTalkingPoints(db(), w.ctx.teacherB, bookingId),
    ).toBeNull();
    await expect(
      meetingTalkingPoints(db(), parentB, bookingId),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    const [audit] = await w.sql<{ n: number }>(
      "select count(*)::int as n from audit_logs where action = 'ptm.talking_points_viewed' and resource_id = $1",
      [bookingId],
    );
    expect(audit!.n).toBe(1);
  });
});

describe("Phase 64: weekly parent learning note", () => {
  const sunday = () => shiftDay(weekStartOf(w.today), 6);
  const at = (day: string) => new Date(`${day}T06:30:00Z`); // noon in India

  it("home tips: only the subject's teachers, no marks", async () => {
    await saveHomeTip(db(), w.ctx.teacherA, {
      conceptId: w.ids.concept!,
      language: "en",
      tip: "Fold a roti in half and then in half again; ask which part is the same.",
    });
    await saveHomeTip(db(), w.ctx.teacherA, {
      conceptId: w.ids.concept!,
      language: "hi",
      tip: "रोटी को आधा और फिर आधा मोड़ें; पूछें कौन सा भाग बराबर है।",
    });
    await expect(
      saveHomeTip(db(), w.ctx.teacherA, {
        conceptId: w.ids.concept!,
        language: "en",
        tip: "Aarav got 8/10 marks",
      }),
    ).rejects.toBeInstanceOf(InterventionInputError);
    await expect(
      saveHomeTip(db(), w.ctx.teacherC, {
        conceptId: w.ids.concept!,
        language: "en",
        tip: "Something else",
      }),
    ).rejects.toBeInstanceOf(InterventionNotFoundError);
    expect(
      (await getHomeTips(db(), w.ctx.teacherA, w.ids.concept!))!.tips.en,
    ).toMatch(/^Fold a roti/);
  });

  it("is off until the owner switches it on; nothing on a weekday", async () => {
    expect(await queueWeeklyLearningNotes(db(), at(sunday()))).toEqual({
      queued: 0,
      skipped: 0,
      already: 0,
    });
    expect(
      await getMyChildWeekLearning(db(), parentA, w.ids.studentA!),
    ).toBeNull();
    await w.enable("education.parent_notes");
    const wednesday = shiftDay(weekStartOf(w.today), 2);
    expect(await queueWeeklyLearningNotes(db(), at(wednesday))).toEqual({
      queued: 0,
      skipped: 0,
      already: 0,
    });
  });

  it("queues one note per guardian and week through the outbox, skipping an opted-out guardian", async () => {
    await recordOptOut(db(), w.ctx.owner, {
      guardianId: w.ids.guardianB!,
      channel: "all",
      reason: "",
    });
    const first = await queueWeeklyLearningNotes(db(), at(sunday()));
    // Bilal's guardian opted out of everything: skipped on both channels, kept with the reason.
    expect(first).toEqual({ queued: 1, skipped: 2, already: 0 });
    // Again the same week: nothing new.
    expect(await queueWeeklyLearningNotes(db(), at(sunday()))).toEqual({
      queued: 0,
      skipped: 0,
      already: 3,
    });
    const notes = await w.sql<{
      guardian_id: string;
      status: string;
      skip_reason: string | null;
      items: { child: string; concept: string }[];
    }>(
      "select guardian_id, status, skip_reason, items from weekly_learning_notes where tenant_id = $1 and channel = 'whatsapp' order by status",
      [w.ids.alpha],
    );
    expect(notes).toEqual([
      expect.objectContaining({
        guardian_id: w.ids.guardianA,
        status: "queued",
        items: [
          expect.objectContaining({
            child: "Aarav Kumarswamy",
            concept: "Equivalent fractions",
          }),
        ],
      }),
      expect.objectContaining({
        guardian_id: w.ids.guardianB,
        status: "skipped",
        skip_reason: "opted_out",
      }),
    ]);
    // Dev's class was taught nothing this week: no note for his guardian.
    expect(notes.some((n) => n.guardian_id === w.ids.guardian5B)).toBe(false);
    const jobs = await w.sql<{ n: number }>(
      "select count(*)::int as n from notification_jobs where event = 'learning_note'",
    );
    expect(jobs[0]!.n).toBe(1);

    const mock = new MockWhatsApp();
    await runJobs(db(), {
      "learning_note.whatsapp": learningNoteHandler(
        { whatsapp: mock, email: offEmail },
        () => at(sunday()),
      ),
    });
    expect(mock.sent).toHaveLength(1);
    expect(mock.sent[0]!.template).toBe("learning_note");
    const words = JSON.stringify(mock.sent[0]!.parameters);
    expect(words).toContain("Equivalent fractions");
    expect(words).not.toMatch(/Bilal|Dev|marks|rank|%/);
    await expect(
      w.sql("delete from weekly_learning_notes where tenant_id = $1", [
        w.ids.alpha,
      ]),
    ).rejects.toThrow(/kept/);
  });

  it("parent portal card: own verified child only, never another family's", async () => {
    const card = await getMyChildWeekLearning(db(), parentA, w.ids.studentA!);
    expect(card).toMatchObject({
      weekStart: weekStartOf(w.today),
      items: [
        {
          subject: "Mathematics",
          concept: "Equivalent fractions",
          tipEn: expect.stringMatching(/^Fold a roti/),
        },
      ],
    });
    expect(
      await getMyChildWeekLearning(db(), parentA, w.ids.studentB!),
    ).toBeNull();
    expect(
      await getMyChildWeekLearning(db(), parentB, w.ids.studentA!),
    ).toBeNull();
  });
});
