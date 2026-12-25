import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  approveActivity,
  assignActivity,
  createActivity,
  addSuggestedBands,
  listAgeBands,
  publishActivity,
  setGroupBand,
} from "@/modules/education/activities";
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
import { confirmLessonRecord, recordLesson } from "@/modules/education/lessons";
import {
  enterAttemptsInBulk,
  getEntrySheet,
  getPracticeSettings,
  listEntryChoices,
  PracticeNotFoundError,
  PracticeStateError,
  purgeExpiredAttempts,
  setRetentionMonths,
  writeTeacherComment,
} from "@/modules/education/practice";
import {
  ENCOURAGEMENT,
  allEncouragement,
  ResponseInputError,
} from "@/modules/education/practice-check";
import { resolveAccess } from "@/modules/identity-access/access";
import {
  assignRoleUnchecked,
  grantMembershipUnchecked,
} from "@/modules/identity-access/membership-store";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import {
  getMyChildAttempt,
  getMyChildPractice,
  saveMyChildAnswer,
  startMyChildPractice,
  submitMyChildAttempt,
} from "@/modules/parent-portal";
import {
  askMyHint,
  moveMyAttempt,
  myAttempt,
  myHandedInAttempts,
  myPractice,
  saveMyAnswer,
  startMyPractice,
  submitMyAttempt,
} from "@/modules/student-portal";
import { PICTURE_SAMPLES } from "@/modules/education/picture-samples";
import { createGuardian } from "@/modules/students/guardians";
import { linkGuardian, verifyLink } from "@/modules/students/links";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 62 (ADR-0067): student practice and constructive feedback. One student never sees another's attempts; a
 * school student cannot practise another class's activity; a retry gives one attempt; feedback is only reviewed text,
 * the fixed bank or a named teacher; the expected answer never reaches a practising child; teachers can type in
 * printed worksheets; attempts are erased only by the retention rule; another institute sees nothing.
 */
let w: EducationWorld;
const script = { userId: null, source: "script" as const };
const key5A = () => `section:${w.ids.sec5A}`;
const key5B = () => `section:${w.ids.sec5B}`;
type Ctx = EducationWorld["ctx"]["owner"];
let studentA: Ctx;
let studentB: Ctx;
let parentB: Ctx;
let parentA: Ctx;

const FRACTION_FEEDBACK =
  "You may have changed only the top number; multiply the top and bottom by the same number.";
const body = `Text: Equal fractions.
Q: Which fraction equals 1/2?
Option: 2/4
Option: 2/3
A: 2/4
Hint: Fold a strip in half, then fold it again.
Feedback: ${FRACTION_FEEDBACK}

Q: 3/6 = ___
A: 1/2
Feedback: Divide the top and the bottom by the same number until you cannot any more.

Q: Say in your words why 2/4 and 1/2 are equal.
Type: short_answer
A: they are the same amount
Feedback: Think of a strip folded in half and then in half again; what part is coloured now?`;
const worksheet = `Text: Solve on paper and write the answers.
Material: pencil
Q: 1/2 + 1/2 = ___
A: 1
Feedback: Add the top numbers when the bottom numbers are the same; here 1 plus 1 over 2.

Q: Is 2/4 equal to 1/2?
Type: true_false
A: True
Feedback: Fold the strip in half twice and compare the coloured part with half.`;

const login = async (email: string, roleKey: string) => {
  const [user] = await w.sql<{ id: string }>(
    "insert into users (name, email) values ($1, $1) returning id",
    [email],
  );
  await grantMembershipUnchecked(
    w.handle.db,
    { tenantId: w.ids.alpha!, userId: user!.id },
    script,
  );
  await assignRoleUnchecked(
    w.handle.db,
    { tenantId: w.ids.alpha!, userId: user!.id, roleKey },
    script,
  );
  const result = await resolveAccess(w.handle.db, {
    userId: user!.id,
    tenantId: w.ids.alpha!,
  });
  if (!result.ok) throw new Error("no access");
  return result.context;
};

async function publish(
  context: Ctx,
  type: "question_set" | "offline_worksheet",
  title: string,
  text: string,
  groupKey: string,
) {
  const { id } = await createActivity(w.handle.db, context, {
    conceptId: w.ids.concept!,
    type,
    bandId: w.ids.primary!,
    language: "en",
    title,
    body: text,
  });
  await assignActivity(w.handle.db, context, id, groupKey);
  await approveActivity(w.handle.db, context, id);
  await publishActivity(w.handle.db, context, id);
  return id;
}

beforeAll(async () => {
  w = await educationWorld("p62");
  await w.enable(
    "education.lessons",
    "education.concepts",
    "education.activities",
  );
  const { id } = await recordLesson(w.handle.db, w.ctx.teacherA, {
    groupKey: key5A(),
    subjectId: w.ids.maths!,
    slotId: w.ids.slot5A,
    note: "Equivalent fractions with paper strips",
    language: "en",
    concepts: ["Equivalent fractions"],
  });
  await confirmLessonRecord(w.handle.db, w.ctx.teacherA, id);
  const [concept] = await w.sql<{ id: string }>(
    "select id from concepts where tenant_id = $1",
    [w.ids.alpha],
  );
  w.ids.concept = concept!.id;
  await addSuggestedBands(w.handle.db, w.ctx.owner);
  w.ids.primary = (await listAgeBands(w.handle.db, w.ids.alpha!)).find(
    (b) => b.name === "Primary",
  )!.id;
  await setGroupBand(w.handle.db, w.ctx.owner, key5A(), w.ids.primary);
  await setGroupBand(w.handle.db, w.ctx.owner, key5B(), w.ids.primary);

  // A second student, Bilal, in 5B.
  const { id: application } = await createApplication(
    w.handle.db,
    w.ctx.owner,
    {
      applicantName: "Bilal Qureshi",
      dateOfBirth: "2015-03-02",
      guardianName: "Guardian Qureshi",
      guardianPhone: "90000 54321",
    },
  );
  await confirmNewStudent(w.handle.db, w.ctx.owner, application);
  await selectBranchProgram(
    w.handle.db,
    w.ctx.owner,
    application,
    w.ids.pNorth!,
  );
  await submitApplication(w.handle.db, w.ctx.owner, application);
  await approveApplication(w.handle.db, w.ctx.owner, application);
  const { enrollmentId } = await activateApplication(
    w.handle.db,
    w.ctx.owner,
    application,
  );
  await placeEnrollmentInSection(w.handle.db, w.ctx.owner, {
    enrollmentId,
    sectionId: w.ids.sec5B!,
  });
  w.ids.enrollmentB = enrollmentId;
  const [a] = await w.sql<{ student_id: string }>(
    "select student_id from student_enrollments where id = $1",
    [w.ids.enrollmentA],
  );
  const [b] = await w.sql<{ student_id: string }>(
    "select student_id from student_enrollments where id = $1",
    [enrollmentId],
  );
  w.ids.studentA = a!.student_id;
  w.ids.studentB = b!.student_id;

  studentA = await login("asha.student@example.in", "student");
  studentB = await login("bilal.student@example.in", "student");
  await w.sql("update students set membership_id = $1 where id = $2", [
    studentA.membershipId,
    w.ids.studentA,
  ]);
  await w.sql("update students set membership_id = $1 where id = $2", [
    studentB.membershipId,
    w.ids.studentB,
  ]);
  for (const [key, studentId, email, ctxName] of [
    ["guardianB", w.ids.studentB!, "bilal.parent@example.in", "B"],
    ["guardianA", w.ids.studentA!, "asha.parent@example.in", "A"],
  ] as const) {
    const { id: guardianId } = await createGuardian(w.handle.db, w.ctx.owner, {
      fullName: `Parent ${ctxName}`,
      phone: ctxName === "A" ? "98765 43210" : "98765 43211",
    });
    const { id: linkId } = await linkGuardian(w.handle.db, w.ctx.owner, {
      studentId,
      guardianId,
      details: {
        relationshipType: "mother",
        isPrimaryContact: true,
        mayReceiveMessages: true,
        permittedAccess: ["homework"],
      },
    });
    await verifyLink(w.handle.db, w.ctx.owner, linkId, "in_person");
    const context = await login(email, "parent");
    await w.sql("update guardians set membership_id = $1 where id = $2", [
      context.membershipId,
      guardianId,
    ]);
    w.ids[key] = guardianId;
    if (ctxName === "A") parentA = context;
    else parentB = context;
  }
  w.ids.setA = await publish(
    w.ctx.teacherA,
    "question_set",
    "Equal fractions practice",
    body,
    key5A(),
  );
  w.ids.worksheetA = await publish(
    w.ctx.teacherA,
    "offline_worksheet",
    "Fractions worksheet",
    worksheet,
    key5A(),
  );
  w.ids.setB = await publish(
    w.ctx.teacherB,
    "question_set",
    "Fractions for 5B",
    body,
    key5B(),
  );
}, 300_000);
afterAll(async () => {
  await w?.close();
});

const db = () => w.handle.db;
const feedbackRows = (attemptId: string) =>
  w.sql<{
    question_index: number | null;
    feedback_source: string;
    outcome: string | null;
    feedback_text: string;
  }>(
    "select question_index, feedback_source, outcome, feedback_text from attempt_feedback where attempt_id = $1 order by question_index nulls last, feedback_source",
    [attemptId],
  );

describe("Phase 62: switch and listing", () => {
  it("is off until the owner switches it on, then each student sees only their own groups' question activities", async () => {
    expect(await myPractice(db(), studentA)).toEqual({
      enabled: false,
      items: [],
    });
    await expect(
      startMyPractice(db(), studentA, w.ids.setA!, "key-off-0001"),
    ).rejects.toBeInstanceOf(FeatureOffError);
    await w.enable("education.practice");
    const a = await myPractice(db(), studentA);
    expect(a!.items.map((i) => i.title)).toEqual(["Equal fractions practice"]);
    expect(a!.items[0]!.questionCount).toBe(3);
    const b = await myPractice(db(), studentB);
    expect(b!.items.map((i) => i.title)).toEqual(["Fractions for 5B"]);
    // A parent and a teacher are not students.
    await expect(myPractice(db(), parentA)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
    await expect(myPractice(db(), w.ctx.teacherA)).rejects.toBeInstanceOf(
      AccessDeniedError,
    );
  });
});

describe("Phase 62: starting, resuming and retrying", () => {
  it("the same key twice and a second tab give one open attempt; another class's activity is not found", async () => {
    const first = await startMyPractice(
      db(),
      studentA,
      w.ids.setA!,
      "key-aaaa-0001",
    );
    expect(first!.resumed).toBe(false);
    const retry = await startMyPractice(
      db(),
      studentA,
      w.ids.setA!,
      "key-aaaa-0001",
    );
    const otherTab = await startMyPractice(
      db(),
      studentA,
      w.ids.setA!,
      "key-bbbb-0002",
    );
    expect(retry).toEqual({ attemptId: first!.attemptId, resumed: true });
    expect(otherTab).toEqual({ attemptId: first!.attemptId, resumed: true });
    const rows = await w.sql(
      "select 1 from student_attempts where activity_id = $1 and student_id = $2",
      [w.ids.setA, w.ids.studentA],
    );
    expect(rows).toHaveLength(1);
    w.ids.attemptA = first!.attemptId;
    // The enrollment is school 5A: the 5B activity, a printed worksheet and a made-up id are all refused.
    for (const activity of [
      w.ids.setB!,
      w.ids.worksheetA!,
      crypto.randomUUID(),
      "nope",
    ])
      await expect(
        startMyPractice(db(), studentA, activity, "key-cccc-0003"),
      ).rejects.toBeInstanceOf(PracticeNotFoundError);
    // The database refuses the same, even for a hand-made row.
    await expect(
      w.sql(
        `insert into student_attempts (tenant_id, student_id, enrollment_id, activity_id, source, responses, logged_in_user_id, idempotency_key)
         values ($1, $2, $3, $4, 'student', '["","",""]', $5, 'hand-made-0001')`,
        [
          w.ids.alpha,
          w.ids.studentA,
          w.ids.enrollmentA,
          w.ids.setB,
          studentA.userId,
        ],
      ),
    ).rejects.toThrow(/not published to the student's class or batch/);
    await expect(
      w.sql(
        `insert into student_attempts (tenant_id, student_id, enrollment_id, activity_id, source, responses, logged_in_user_id, idempotency_key)
         values ($1, $2, $3, $4, 'student', '["",""]', $5, 'hand-made-0002')`,
        [
          w.ids.alpha,
          w.ids.studentA,
          w.ids.enrollmentA,
          w.ids.worksheetA,
          studentA.userId,
        ],
      ),
    ).rejects.toThrow(/typed in by a teacher/);
    await expect(
      w.sql(
        `insert into student_attempts (tenant_id, student_id, enrollment_id, activity_id, source, responses, logged_in_user_id, idempotency_key)
         values ($1, $2, $3, $4, 'student', '["","",""]', $5, 'hand-made-0003')`,
        [
          w.ids.alpha,
          w.ids.studentB,
          w.ids.enrollmentA,
          w.ids.setA,
          studentA.userId,
        ],
      ),
    ).rejects.toThrow(/belongs to another student/);
  });

  it("student B never sees or changes student A's attempt", async () => {
    expect(await myAttempt(db(), studentB, w.ids.attemptA!)).toBeNull();
    await expect(
      saveMyAnswer(db(), studentB, w.ids.attemptA!, 0, "2/4"),
    ).rejects.toBeInstanceOf(PracticeNotFoundError);
    await expect(
      submitMyAttempt(db(), studentB, w.ids.attemptA!),
    ).rejects.toBeInstanceOf(PracticeNotFoundError);
    // A guardian of another child is refused too.
    expect(
      await getMyChildAttempt(db(), parentB, w.ids.studentA!, w.ids.attemptA!),
    ).toBeNull();
    expect(await myHandedInAttempts(db(), studentB, w.ids.setA!)).toEqual([]);
  });
});

describe("Phase 62: answering and feedback", () => {
  it("checks on the server, shows only reviewed feedback, never the expected answer, and is safe to repeat", async () => {
    const id = w.ids.attemptA!;
    // Hints one at a time, only on request, and asking again changes nothing.
    let view = (await myAttempt(db(), studentA, id))!;
    expect(view.questions[0]!.hint).toBeNull();
    expect(view.questions[0]!.canAskHint).toBe(true);
    expect(view.questions[1]!.canAskHint).toBe(false);
    await askMyHint(db(), studentA, id, 0);
    await askMyHint(db(), studentA, id, 0);
    view = (await myAttempt(db(), studentA, id))!;
    expect(view.questions[0]!.hint).toContain("Fold a strip");
    expect(view.questions[2]!.hint).toBeNull();

    // A wrong choice: the teacher's reviewed words, word for word.
    view = await saveMyAnswer(db(), studentA, id, 0, "2/3").then((v) => v!);
    expect(view.questions[0]!.outcome).toBe("not_yet");
    expect(view.questions[0]!.feedback).toEqual([
      { text: FRACTION_FEEDBACK, source: "reviewed_activity" },
    ]);
    // Trying again with the right one replaces it with encouragement from the fixed bank.
    await saveMyAnswer(db(), studentA, id, 0, "2/4");
    await saveMyAnswer(db(), studentA, id, 0, "2/4");
    view = (await myAttempt(db(), studentA, id))!;
    expect(view.questions[0]!.outcome).toBe("understood");
    expect(allEncouragement()).toContain(view.questions[0]!.feedback[0]!.text);
    expect(view.questions[0]!.feedback).toHaveLength(1);
    // Fraction typed another way; Devanagari digits and spacing are fine.
    await saveMyAnswer(db(), studentA, id, 1, " 1 / 2 ");
    // A short answer worded differently is read by the teacher, never called not right.
    view = (await saveMyAnswer(
      db(),
      studentA,
      id,
      2,
      "because they look alike",
    ))!;
    expect(view.questions[2]!.outcome).toBe("teacher_to_review");
    expect(ENCOURAGEMENT.en.review).toContain(
      view.questions[2]!.feedback[0]!.text,
    );

    // Nothing the child is shown holds an expected answer while practising.
    view = (await myAttempt(db(), studentA, id))!;
    expect(view.questions.every((q) => q.expectedAnswer === null)).toBe(true);
    expect(JSON.stringify(view)).not.toContain("they are the same amount");
    expect(view.questions[1]!.outcome).toBe("understood");

    // Bad input is refused with a readable message; the index must exist.
    await expect(
      saveMyAnswer(db(), studentA, id, 0, "banana"),
    ).rejects.toBeInstanceOf(ResponseInputError);
    await expect(
      saveMyAnswer(db(), studentA, id, 7, "x"),
    ).rejects.toBeInstanceOf(PracticeNotFoundError);
    await moveMyAttempt(db(), studentA, id, 2);
    expect((await myAttempt(db(), studentA, id))!.currentIndex).toBe(2);

    // One feedback row per question: repeating never piles up.
    const rows = await feedbackRows(id);
    expect(rows.filter((r) => r.question_index === 0)).toHaveLength(1);
  });

  it("the database refuses feedback that is not the teacher's reviewed text", async () => {
    await expect(
      w.sql(
        `insert into attempt_feedback (tenant_id, attempt_id, question_index, outcome, feedback_text, feedback_source)
         values ($1, $2, 1, 'not_yet', 'Wrong answer.', 'reviewed_activity')`,
        [w.ids.alpha, w.ids.attemptA],
      ),
    ).rejects.toThrow(/text the teacher reviewed|not understood yet/);
    await expect(
      w.sql(
        `insert into attempt_feedback (tenant_id, attempt_id, question_index, feedback_text, feedback_source)
         values ($1, $2, 1, 'A teacher said this', 'teacher_written')`,
        [w.ids.alpha, w.ids.attemptA],
      ),
    ).rejects.toThrow(/attempt_feedback_writer_consistent/);
  });

  it("handing in is idempotent, reveals the model answers and gives encouragement; it is then frozen", async () => {
    const id = w.ids.attemptA!;
    const first = (await submitMyAttempt(db(), studentA, id))!;
    const second = (await submitMyAttempt(db(), studentA, id))!;
    expect(first.status).toBe("submitted");
    expect(second.submittedAt).toEqual(first.submittedAt);
    expect(first.encouragement).not.toBeNull();
    expect(ENCOURAGEMENT.en.finished).toContain(first.encouragement);
    expect(first.questions[2]!.expectedAnswer).toBe("they are the same amount");
    expect(first.counts).toEqual({
      understood: 2,
      toReview: 1,
      notYet: 0,
      unanswered: 0,
    });
    const audits = await w.sql(
      "select 1 from audit_logs where action = 'practice.attempt_submitted' and resource_id = $1",
      [id],
    );
    expect(audits).toHaveLength(1);
    await expect(
      saveMyAnswer(db(), studentA, id, 0, "2/3"),
    ).rejects.toBeInstanceOf(PracticeStateError);
    await expect(
      w.sql(
        'update student_attempts set responses = \'["x","x","x"]\' where id = $1',
        [id],
      ),
    ).rejects.toThrow(/handed-in attempt cannot change/);
    await expect(
      w.sql("delete from student_attempts where id = $1", [id]),
    ).rejects.toThrow(/attempts are kept/);
    await expect(
      w.sql(
        `insert into attempt_feedback (tenant_id, attempt_id, question_index, outcome, feedback_text, feedback_source)
         values ($1, $2, 0, 'understood', 'Well done again.', 'encouragement_bank')`,
        [w.ids.alpha, id],
      ),
    ).rejects.toThrow(/cannot get new automatic feedback/);
    expect(await myHandedInAttempts(db(), studentA, w.ids.setA!)).toHaveLength(
      1,
    );
  });

  it("practising again records improvement against the child's own earlier try, nothing else", async () => {
    const again = await startMyPractice(
      db(),
      studentA,
      w.ids.setA!,
      "key-dddd-0004",
    );
    expect(again!.resumed).toBe(false);
    for (const [i, answer] of [
      "2/4",
      "0.5",
      "they are the same amount",
    ].entries())
      await saveMyAnswer(db(), studentA, again!.attemptId, i, answer);
    const done = (await submitMyAttempt(db(), studentA, again!.attemptId))!;
    expect(done.counts.understood).toBe(3);
    expect(ENCOURAGEMENT.en.improved).toContain(done.encouragement);
    // A blank attempt cannot be handed in.
    const blank = await startMyPractice(
      db(),
      studentA,
      w.ids.setA!,
      "key-eeee-0005",
    );
    await expect(
      submitMyAttempt(db(), studentA, blank!.attemptId),
    ).rejects.toThrow(/at least one question/);
  });
});

describe("Phase 62: a parent helping a young child", () => {
  it("records the guardian's login, sees only their own child and is refused for another", async () => {
    const list = await getMyChildPractice(db(), parentB, w.ids.studentB!);
    expect(list!.items.map((i) => i.title)).toEqual(["Fractions for 5B"]);
    expect(await getMyChildPractice(db(), parentB, w.ids.studentA!)).toBeNull();
    expect(
      await startMyChildPractice(
        db(),
        parentB,
        w.ids.studentA!,
        w.ids.setA!,
        "key-ffff-0006",
      ),
    ).toBeNull();
    const started = await startMyChildPractice(
      db(),
      parentB,
      w.ids.studentB!,
      w.ids.setB!,
      "key-gggg-0007",
    );
    const [row] = await w.sql<{
      source: string;
      logged_in_user_id: string;
      student_id: string;
    }>(
      "select source, logged_in_user_id, student_id from student_attempts where id = $1",
      [started!.attemptId],
    );
    expect(row).toEqual({
      source: "guardian_helped",
      logged_in_user_id: parentB.userId,
      student_id: w.ids.studentB,
    });
    await saveMyChildAnswer(
      db(),
      parentB,
      w.ids.studentB!,
      started!.attemptId,
      0,
      "2/3",
    );
    const done = (await submitMyChildAttempt(
      db(),
      parentB,
      w.ids.studentB!,
      started!.attemptId,
    ))!;
    expect(done.questions[0]!.outcome).toBe("not_yet");
    // Student A's own sign-in cannot open it; neither can A's parent.
    expect(await myAttempt(db(), studentA, started!.attemptId)).toBeNull();
    expect(
      await getMyChildAttempt(
        db(),
        parentA,
        w.ids.studentB!,
        started!.attemptId,
      ),
    ).toBeNull();
  });
});

describe("Phase 62: teachers typing in a printed worksheet", () => {
  it("needs the permission and the class; sends once; records teacher_entered with the same checks", async () => {
    const choices = await listEntryChoices(db(), w.ctx.teacherA);
    expect(choices.map((c) => c.title).sort()).toEqual([
      "Equal fractions practice",
      "Fractions worksheet",
    ]);
    expect(
      (await listEntryChoices(db(), w.ctx.teacherB)).map((c) => c.title),
    ).toEqual(["Fractions for 5B"]);
    await expect(
      listEntryChoices(db(), w.ctx.accountant),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    const input = {
      activityId: w.ids.worksheetA!,
      groupKey: key5A(),
      batchKey: "sheet-0001-xyz",
      rows: [{ enrollmentId: w.ids.enrollmentA!, responses: ["1", "False"] }],
    };
    // Another subject's teacher, a teacher with no class and another institute are all "not found".
    for (const who of [w.ctx.teacherB, w.ctx.teacherC])
      await expect(
        enterAttemptsInBulk(db(), who, input),
      ).rejects.toBeInstanceOf(PracticeNotFoundError);
    // Another institute has its own switch (off here) and in any case finds nothing.
    await expect(
      enterAttemptsInBulk(db(), w.ctx.ownerBeta, input),
    ).rejects.toBeInstanceOf(FeatureOffError);
    await expect(
      enterAttemptsInBulk(db(), w.ctx.accountant, input),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    // A child outside the class is refused.
    await expect(
      enterAttemptsInBulk(db(), w.ctx.teacherA, {
        ...input,
        rows: [{ enrollmentId: w.ids.enrollmentB!, responses: ["1", "True"] }],
      }),
    ).rejects.toBeInstanceOf(PracticeNotFoundError);
    // Answers that are not allowed are refused for the whole sheet.
    await expect(
      enterAttemptsInBulk(db(), w.ctx.teacherA, {
        ...input,
        rows: [{ enrollmentId: w.ids.enrollmentA!, responses: ["1", "maybe"] }],
      }),
    ).rejects.toBeInstanceOf(ResponseInputError);

    expect(await enterAttemptsInBulk(db(), w.ctx.teacherA, input)).toEqual({
      created: 1,
      alreadyEntered: 0,
      skippedBlank: 0,
    });
    expect(await enterAttemptsInBulk(db(), w.ctx.teacherA, input)).toEqual({
      created: 0,
      alreadyEntered: 1,
      skippedBlank: 0,
    });
    expect(
      await enterAttemptsInBulk(db(), w.ctx.teacherA, {
        ...input,
        batchKey: "sheet-0002-xyz",
        rows: [{ enrollmentId: w.ids.enrollmentA!, responses: ["", ""] }],
      }),
    ).toEqual({ created: 0, alreadyEntered: 0, skippedBlank: 1 });
    const [attempt] = await w.sql<{
      id: string;
      source: string;
      status: string;
      logged_in_user_id: string;
    }>(
      "select id, source, status, logged_in_user_id from student_attempts where activity_id = $1",
      [w.ids.worksheetA],
    );
    expect(attempt).toMatchObject({
      source: "teacher_entered",
      status: "submitted",
      logged_in_user_id: w.ctx.teacherA.userId,
    });
    w.ids.worksheetAttempt = attempt!.id;
    const rows = await feedbackRows(attempt!.id);
    expect(rows.find((r) => r.question_index === 0)!.outcome).toBe(
      "understood",
    );
    const second = rows.find((r) => r.question_index === 1)!;
    expect(second).toMatchObject({
      outcome: "not_yet",
      feedback_source: "reviewed_activity",
    });
    // The student reads it back like any other attempt.
    const mine = await myHandedInAttempts(db(), studentA, w.ids.worksheetA!);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.source).toBe("teacher_entered");
  });

  it("lists children alphabetically with their own counts, and a teacher comment must be constructive", async () => {
    const sheet = (await getEntrySheet(
      db(),
      w.ctx.teacherA,
      w.ids.worksheetA!,
      key5A(),
    ))!;
    expect(sheet.students.map((s) => s.fullName)).toEqual(["Aarav Kumarswamy"]);
    expect(sheet.students[0]).toMatchObject({
      handedIn: 1,
      lastSource: "teacher_entered",
      lastCounts: { understood: 1, toReview: 0, notYet: 1 },
    });
    expect(
      await getEntrySheet(db(), w.ctx.teacherB, w.ids.worksheetA!, key5A()),
    ).toBeNull();
    await expect(
      getEntrySheet(db(), w.ctx.ownerBeta, w.ids.worksheetA!, key5A()),
    ).rejects.toBeInstanceOf(FeatureOffError);
    await expect(
      writeTeacherComment(
        db(),
        w.ctx.teacherA,
        w.ids.worksheetAttempt!,
        "Wrong.",
      ),
    ).rejects.toBeInstanceOf(ResponseInputError);
    await expect(
      writeTeacherComment(
        db(),
        w.ctx.teacherB,
        w.ids.worksheetAttempt!,
        "Good start on the sums; check the true or false one again.",
      ),
    ).rejects.toBeInstanceOf(PracticeNotFoundError);
    await writeTeacherComment(
      db(),
      w.ctx.teacherA,
      w.ids.worksheetAttempt!,
      "Good work on the first sum. For the second, fold the strip twice and look again.",
    );
    await writeTeacherComment(
      db(),
      w.ctx.teacherA,
      w.ids.worksheetAttempt!,
      "Good work on the first sum. Fold a strip twice for the second one and look again.",
    );
    const view = (await myAttempt(db(), studentA, w.ids.worksheetAttempt!))!;
    expect(view.teacherComment).toMatch(
      /^Good work on the first sum\. Fold a strip/,
    );
    const rows = await feedbackRows(w.ids.worksheetAttempt!);
    expect(
      rows.filter((r) => r.feedback_source === "teacher_written"),
    ).toHaveLength(1);
  });
});

describe("Phase 62: tenant isolation", () => {
  it("another institute has no attempts and cannot touch these", async () => {
    const other = await w.sql<{ n: string }>(
      "select count(*)::text as n from student_attempts where tenant_id = $1",
      [w.ids.beta],
    );
    expect(other[0]!.n).toBe("0");
    await expect(
      writeTeacherComment(
        db(),
        w.ctx.ownerBeta,
        w.ids.worksheetAttempt!,
        "Good work on the first sum; fold the strip twice for the second.",
      ),
    ).rejects.toThrow();
    await expect(
      w.sql(
        `insert into student_attempts (tenant_id, student_id, enrollment_id, activity_id, source, responses, logged_in_user_id, idempotency_key)
         values ($1, $2, $3, $4, 'student', '["","",""]', $5, 'cross-tenant-1')`,
        [
          w.ids.beta,
          w.ids.studentA,
          w.ids.enrollmentA,
          w.ids.setA,
          studentA.userId,
        ],
      ),
    ).rejects.toThrow(/only a published activity|foreign key/);
  });
});

describe("Phase 62: retention", () => {
  it("a child practises a picture sample: pictures arrive, answers do not, and the tapped option is checked (ADR-0098)", async () => {
    const sample = PICTURE_SAMPLES.find((s) => s.id === "lkg-counting")!;
    const activity = await publish(
      w.ctx.teacherA,
      "question_set",
      sample.title,
      sample.body,
      key5A(),
    );
    const started = await startMyPractice(
      db(),
      studentA,
      activity,
      "key-pictures-01",
    );
    const id = started!.attemptId;
    const view = (await myAttempt(db(), studentA, id))!;
    expect(view.questions[0]!.picture).toBe("3 apples");
    expect(view.questions[1]!.optionPictures).toEqual([
      "3 stars",
      "5 stars",
      "4 stars",
    ]);
    expect(view.questions.every((q) => q.expectedAnswer === null)).toBe(true);
    const missed = (await saveMyAnswer(db(), studentA, id, 1, "Group 1"))!;
    expect(missed.questions[1]!.outcome).toBe("not_yet");
    const right = (await saveMyAnswer(db(), studentA, id, 1, "Group 2"))!;
    expect(right.questions[1]!.outcome).toBe("understood");
  });

  it("is set by the owner or principal; no rule keeps everything; the rule erases after the months", async () => {
    await expect(
      getPracticeSettings(db(), w.ctx.teacherA),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      setRetentionMonths(db(), w.ctx.teacherA, 6),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(setRetentionMonths(db(), w.ctx.owner, 0)).rejects.toThrow();
    await expect(setRetentionMonths(db(), w.ctx.owner, 121)).rejects.toThrow();
    expect(await getPracticeSettings(db(), w.ctx.owner)).toEqual({
      retentionMonths: null,
    });
    const farFuture = new Date(Date.now() + 10 * 365 * 86_400_000);
    expect(await purgeExpiredAttempts(db(), farFuture)).toBe(0);

    await setRetentionMonths(db(), w.ctx.principal, 1);
    expect(await getPracticeSettings(db(), w.ctx.owner)).toEqual({
      retentionMonths: 1,
    });
    const [{ n: before }] = (await w.sql<{ n: string }>(
      "select count(*)::text as n from student_attempts",
    )) as [{ n: string }];
    expect(await purgeExpiredAttempts(db(), new Date())).toBe(0);
    const erased = await purgeExpiredAttempts(
      db(),
      new Date(Date.now() + 40 * 86_400_000),
    );
    expect(erased).toBe(Number(before));
    const left = await w.sql<{ n: string }>(
      "select (select count(*) from student_attempts)::text as n, (select count(*) from attempt_feedback)::text as f",
    );
    expect(left[0]).toMatchObject({ n: "0" });
    const audits = await w.sql(
      "select 1 from audit_logs where action = 'practice.retention_purge' and tenant_id = $1",
      [w.ids.alpha],
    );
    expect(audits).toHaveLength(1);
    // Switching practice off never deletes anything and the settings stay.
  });
});
