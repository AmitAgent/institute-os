import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MockTextProvider } from "@/integrations/ai-providers/mock";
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
import {
  addSuggestedBands,
  approveActivity,
  assignActivity,
  createActivity,
  listAgeBands,
  publishActivity,
  setGroupBand,
} from "@/modules/education/activities";
import { setEducationAiBudget } from "@/modules/education/ai";
import {
  decideMisconception,
  decideRecommendation,
  getConceptInsight,
  getStudentConcepts,
  InsightNotFoundError,
  InsightStateError,
  listDueRetentionChecks,
  listInsightChoices,
  proposeInsights,
  rateOpenAnswer,
  recordCheck,
  recordObservation,
  recordRetentionCheck,
  scheduleRetentionChecks,
  setInsightSettings,
  suggestRating,
  summariseGroupConcepts,
  withdrawEvidence,
  writeRecommendation,
} from "@/modules/education/insights";
import { confirmLessonRecord, recordLesson } from "@/modules/education/lessons";
import {
  enterAttemptsInBulk,
  purgeExpiredAttempts,
  setRetentionMonths,
} from "@/modules/education/practice";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 63 (ADR-0068): understanding evidence and teacher insights. Practice hand-ins become evidence; below the
 * minimum the page draws no conclusion; "may need help" always shows the evidence behind it; an AI rating suggestion
 * never becomes evidence and its request holds no student data; a dismissed next step stays dismissed; a teacher sees
 * only their own classes; another institute sees nothing; evidence goes with its attempt under the retention rule.
 */
let w: EducationWorld;
const key5A = () => `section:${w.ids.sec5A}`;
const key5B = () => `section:${w.ids.sec5B}`;
const db = () => w.handle.db;

const body = `Text: Equal fractions.
Q: Which fraction equals 1/2?
Option: 2/4
Option: 2/3
A: 2/4
Feedback: You may have changed only the top number; multiply the top and bottom by the same number.

Q: 3/6 = ___
A: 1/2
Feedback: Divide the top and the bottom by the same number until you cannot any more.

Q: Say in your words why 2/4 and 1/2 are equal.
Type: short_answer
A: they are the same amount
Feedback: Think of a strip folded in half and then in half again; what part is coloured now?`;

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

let batch = 0;
const enter = (rows: { enrollmentId: string; responses: string[] }[]) =>
  enterAttemptsInBulk(db(), w.ctx.teacherA, {
    activityId: w.ids.setA!,
    groupKey: key5A(),
    batchKey: `batch-key-${++batch}`,
    rows,
  });

beforeAll(async () => {
  w = await educationWorld("p63");
  await w.enable(
    "education.lessons",
    "education.concepts",
    "education.activities",
    "education.practice",
  );
  // Taught five days ago, so a retention check can fall due.
  const { id } = await recordLesson(db(), w.ctx.teacherA, {
    groupKey: key5A(),
    subjectId: w.ids.maths!,
    taughtOn: shiftDay(w.today, -5),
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
  await addSuggestedBands(db(), w.ctx.owner);
  w.ids.primary = (await listAgeBands(db(), w.ids.alpha!)).find(
    (b) => b.name === "Primary",
  )!.id;
  await setGroupBand(db(), w.ctx.owner, key5A(), w.ids.primary);
  await setGroupBand(db(), w.ctx.owner, key5B(), w.ids.primary);
  const { id: activity } = await createActivity(db(), w.ctx.teacherA, {
    conceptId: w.ids.concept,
    type: "question_set",
    bandId: w.ids.primary,
    language: "en",
    title: "Equal fractions practice",
    body,
  });
  await assignActivity(db(), w.ctx.teacherA, activity, key5A());
  await approveActivity(db(), w.ctx.teacherA, activity);
  await publishActivity(db(), w.ctx.teacherA, activity);
  w.ids.setA = activity;
  w.ids.enrollmentB = await addStudent("Bilal Qureshi", "sec5A");
  w.ids.enrollmentC = await addStudent("Chitra Menon", "sec5A");
  w.ids.enrollment5B = await addStudent("Dev Sharma", "sec5B");
}, 300_000);
afterAll(async () => {
  await w?.close();
});

const evidenceRows = () =>
  w.sql<{
    enrollment_id: string;
    evidence_type: string;
    result: string;
    detail: Record<string, number>;
  }>(
    "select enrollment_id, evidence_type, result, detail from assessment_evidence where tenant_id = $1 order by created_at, id",
    [w.ids.alpha],
  );

describe("Phase 63: practice becomes evidence", () => {
  it("writes one evidence row per handed-in attempt from its checked closed answers, even before the switch is on", async () => {
    const result = await enter([
      // Aarav: both closed answers right; the open answer waits for the teacher.
      {
        enrollmentId: w.ids.enrollmentA!,
        responses: ["2/4", "1/2", "Aarav thinks both are half of the strip"],
      },
      // Bilal and Chitra: the same mistake twice.
      { enrollmentId: w.ids.enrollmentB!, responses: ["2/3", "2/6", ""] },
      { enrollmentId: w.ids.enrollmentC!, responses: ["2/3", "1/2", ""] },
    ]);
    expect(result.created).toBe(3);
    const rows = await evidenceRows();
    expect(
      Object.fromEntries(rows.map((r) => [r.enrollment_id, r.result])),
    ).toEqual({
      [w.ids.enrollmentA!]: "understood",
      [w.ids.enrollmentB!]: "not_yet",
      [w.ids.enrollmentC!]: "partly",
    });
    expect(
      rows.find((r) => r.enrollment_id === w.ids.enrollmentA)!.detail,
    ).toEqual({ understood: 2, notYet: 0, toReview: 1 });
    expect(new Set(rows.map((r) => r.evidence_type))).toEqual(
      new Set(["practice"]),
    );
  });

  it("is hidden until the owner switches insights on; then a teacher sees only their own classes", async () => {
    await expect(
      getConceptInsight(db(), w.ctx.teacherA, key5A(), w.ids.concept!),
    ).rejects.toBeInstanceOf(FeatureOffError);
    expect(await listInsightChoices(db(), w.ctx.teacherA)).toEqual([]);
    await w.enable("education.insights");
    const mine = await listInsightChoices(db(), w.ctx.teacherA);
    expect(mine.map((c) => [c.groupKey, c.conceptTitle, c.evidence])).toEqual([
      [key5A(), "Equivalent fractions", 3],
    ]);
    // Teacher B teaches 5B only; teacher C nothing; the accountant has no insight permission.
    expect(await listInsightChoices(db(), w.ctx.teacherB)).toEqual([]);
    expect(
      await getConceptInsight(db(), w.ctx.teacherB, key5A(), w.ids.concept!),
    ).toBeNull();
    expect(
      await getConceptInsight(db(), w.ctx.teacherC, key5A(), w.ids.concept!),
    ).toBeNull();
    await expect(
      getConceptInsight(db(), w.ctx.accountant, key5A(), w.ids.concept!),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    // The North coordinator (syllabus manager) sees it; the South coordinator does not.
    expect(
      await getConceptInsight(db(), w.ctx.coordinator, key5A(), w.ids.concept!),
    ).not.toBeNull();
    expect(
      await getConceptInsight(
        db(),
        w.ctx.coordinatorSouth,
        key5A(),
        w.ids.concept!,
      ),
    ).toBeNull();
  });
});

describe("Phase 63: minimum evidence", () => {
  it("says not enough evidence yet below the minimum, and proposes nothing", async () => {
    await setInsightSettings(db(), w.ctx.owner, {
      minEvidence: 4,
      retentionCheckDays: 3,
    });
    const page = (await getConceptInsight(
      db(),
      w.ctx.teacherA,
      key5A(),
      w.ids.concept!,
    ))!;
    expect(page.totalEvidence).toBe(3);
    expect(page.enoughEvidence).toBe(false);
    expect(page.mayNeedHelp).toEqual([]);
    expect(page.mistakes).toEqual([]);
    expect(page.children.every((c) => c.judgement.state === "not_enough")).toBe(
      true,
    );
    expect(
      await proposeInsights(db(), w.ctx.teacherA, key5A(), w.ids.concept!),
    ).toEqual({ mistakes: 0, steps: 0 });
    // The settings are the owner's and principal's.
    await expect(
      setInsightSettings(db(), w.ctx.teacherA, {
        minEvidence: 2,
        retentionCheckDays: 3,
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("above the minimum, lists who may need help with the evidence behind it, and common mistakes", async () => {
    await setInsightSettings(db(), w.ctx.owner, {
      minEvidence: 2,
      retentionCheckDays: 3,
    });
    await enter([
      { enrollmentId: w.ids.enrollmentB!, responses: ["2/3", "2/6", ""] },
      { enrollmentId: w.ids.enrollmentC!, responses: ["2/3", "2/6", ""] },
    ]);
    const page = (await getConceptInsight(
      db(),
      w.ctx.teacherA,
      key5A(),
      w.ids.concept!,
    ))!;
    expect(page.enoughEvidence).toBe(true);
    // Alphabetical, never by results.
    expect(page.children.map((c) => c.fullName)).toEqual([
      "Aarav Kumarswamy",
      "Bilal Qureshi",
      "Chitra Menon",
    ]);
    expect(page.children[0]!.judgement.state).toBe("not_enough");
    expect(page.mayNeedHelp.map((c) => c.fullName)).toEqual([
      "Bilal Qureshi",
      "Chitra Menon",
    ]);
    // Why: the two latest pieces of evidence, both not right yet.
    expect(page.mayNeedHelp[0]!.judgement.basis.map((b) => b.result)).toEqual([
      "not_yet",
      "not_yet",
    ]);
    expect(page.mistakes).toEqual([
      expect.objectContaining({ answer: "2/3", children: 2, questionIndex: 0 }),
      expect.objectContaining({ answer: "2/6", children: 2, questionIndex: 1 }),
    ]);
  });
});

describe("Phase 63: open answers and AI rating suggestions", () => {
  it("sends no student data to the model and saves only the teacher's rating as evidence", async () => {
    const page = (await getConceptInsight(
      db(),
      w.ctx.teacherA,
      key5A(),
      w.ids.concept!,
    ))!;
    expect(page.openAnswers).toHaveLength(1);
    const open = page.openAnswers[0]!;
    expect(open.childName).toBe("Aarav Kumarswamy");
    const input = {
      groupKey: key5A(),
      conceptId: w.ids.concept!,
      attemptId: open.attemptId,
      questionIndex: open.questionIndex,
    };
    // AI help needs its own switch and a budget.
    await expect(
      suggestRating(db(), w.ctx.teacherA, input, new MockTextProvider()),
    ).rejects.toBeInstanceOf(FeatureOffError);
    await w.enable("education.ai");
    await setEducationAiBudget(db(), w.ctx.owner, 5);
    // Aarav typed his own name into the answer: it is taken out before the model sees it.
    const provider = new MockTextProvider();
    provider.answerNext(
      JSON.stringify({
        rating: "understood",
        reason: "Says both are half of the same whole.",
      }),
    );
    const suggestion = await suggestRating(
      db(),
      w.ctx.teacherA,
      input,
      provider,
    );
    expect(suggestion.result).toBe("understood");
    const sent = provider.calls[0]!;
    expect(`${sent.system}\n${sent.prompt}`).not.toMatch(
      /Aarav|Kumarswamy|Bilal|Chitra|90000|Guardian|5A|Teacher A|[0-9a-f]{8}-[0-9a-f]{4}/,
    );
    expect(sent.prompt).toContain("Equivalent fractions");
    expect(sent.prompt).toContain("[student] thinks both are half");
    // The suggestion is not evidence.
    let after = (await getConceptInsight(
      db(),
      w.ctx.teacherA,
      key5A(),
      w.ids.concept!,
    ))!;
    expect(after.byType.explanation_check).toBe(0);
    expect(after.openAnswers[0]!.suggestion?.result).toBe("understood");
    // The teacher decides "partly"; that is what is saved.
    await rateOpenAnswer(db(), w.ctx.teacherA, {
      ...input,
      result: "partly",
      note: "Right idea; ask for a drawing",
    });
    after = (await getConceptInsight(
      db(),
      w.ctx.teacherA,
      key5A(),
      w.ids.concept!,
    ))!;
    expect(after.byType.explanation_check).toBe(1);
    expect(after.openAnswers).toEqual([]);
    const [row] = await w.sql<{ result: string; recorded_by_user_id: string }>(
      "select result, recorded_by_user_id from assessment_evidence where evidence_type = 'explanation_check'",
    );
    expect(row).toEqual({
      result: "partly",
      recorded_by_user_id: w.ctx.teacherA.userId,
    });
    // Rated once; another teacher cannot; the database refuses rating a closed answer.
    await expect(
      rateOpenAnswer(db(), w.ctx.teacherA, { ...input, result: "understood" }),
    ).rejects.toBeInstanceOf(InsightNotFoundError);
    await expect(
      rateOpenAnswer(db(), w.ctx.teacherB, { ...input, result: "understood" }),
    ).rejects.toBeInstanceOf(InsightNotFoundError);
    await expect(
      w.sql(
        `insert into assessment_evidence (tenant_id, student_id, enrollment_id, concept_id, evidence_type, result, attempt_id,
           question_index, recorded_by_user_id)
         select tenant_id, student_id, enrollment_id, $2, 'explanation_check', 'understood', id, 0, $3
         from student_attempts where id = $1`,
        [open.attemptId, w.ids.concept, w.ctx.teacherA.userId],
      ),
    ).rejects.toThrow(/waits for the teacher/);
  });
});

describe("Phase 63: next steps and common mistakes", () => {
  it("proposes by rule, a dismissed step stays dismissed, and a decision is final", async () => {
    const first = await proposeInsights(
      db(),
      w.ctx.teacherA,
      key5A(),
      w.ids.concept!,
    );
    // Aarav now has two pieces of evidence too, so 2 of the 3 children with enough evidence may need help: reteach.
    expect(first).toEqual({ mistakes: 2, steps: 4 });
    let page = (await getConceptInsight(
      db(),
      w.ctx.teacherA,
      key5A(),
      w.ids.concept!,
    ))!;
    const steps = page.recommendations;
    expect(steps.map((s) => [s.action, s.childName, s.status])).toEqual([
      ["extra_practice", "Bilal Qureshi", "proposed"],
      ["extra_practice", "Chitra Menon", "proposed"],
      ["small_group", null, "proposed"],
      ["reteach", null, "proposed"],
    ]);
    expect(steps.every((s) => s.evidenceIds.length >= 2)).toBe(true);
    // Stored words never name a child.
    expect(steps.map((s) => s.text).join(" ")).not.toMatch(/Bilal|Chitra/);
    const small = steps[2]!;
    await decideRecommendation(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      id: small.id,
      decision: "dismiss",
    });
    await decideRecommendation(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      id: steps[0]!.id,
      decision: "edit",
      text: "Ten minutes with fraction strips before Friday's class.",
    });
    await expect(
      decideRecommendation(db(), w.ctx.teacherA, {
        groupKey: key5A(),
        id: small.id,
        decision: "accept",
      }),
    ).rejects.toBeInstanceOf(InsightStateError);
    await expect(
      w.sql(
        "update learning_recommendations set status = 'accepted' where id = $1",
        [small.id],
      ),
    ).rejects.toThrow(/already decided/);
    await expect(
      w.sql("delete from learning_recommendations where id = $1", [small.id]),
    ).rejects.toThrow(/kept/);
    // Proposing again adds nothing: the dismissed step is not back.
    expect(
      await proposeInsights(db(), w.ctx.teacherA, key5A(), w.ids.concept!),
    ).toEqual({ mistakes: 0, steps: 0 });
    page = (await getConceptInsight(
      db(),
      w.ctx.teacherA,
      key5A(),
      w.ids.concept!,
    ))!;
    expect(page.recommendations.map((s) => s.status)).toEqual([
      "edited",
      "proposed",
      "dismissed",
      "proposed",
    ]);
    expect(page.recommendations[0]!.text).toBe(
      "Ten minutes with fraction strips before Friday's class.",
    );
    // Another teacher cannot decide 5A's steps.
    await expect(
      decideRecommendation(db(), w.ctx.teacherB, {
        groupKey: key5A(),
        id: steps[1]!.id,
        decision: "accept",
      }),
    ).rejects.toBeInstanceOf(InsightNotFoundError);
    // A teacher's own step is saved as accepted.
    await writeRecommendation(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      conceptId: w.ids.concept!,
      action: "check_again",
      text: "Ask the class to fold strips again on Monday.",
    });
  });

  it("a dismissed common mistake is not proposed again; a confirmed one may be reworded", async () => {
    const page = (await getConceptInsight(
      db(),
      w.ctx.teacherA,
      key5A(),
      w.ids.concept!,
    ))!;
    expect(page.summaries.map((s) => s.pattern)).toEqual([
      "2 children answered “2/3” to “Which fraction equals 1/2?”.",
      "2 children answered “2/6” to “3/6 = ___”.",
    ]);
    await decideMisconception(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      id: page.summaries[0]!.id,
      decision: "confirm",
      pattern: "Changing only the top number of the fraction.",
    });
    await decideMisconception(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      id: page.summaries[1]!.id,
      decision: "dismiss",
    });
    expect(
      (await proposeInsights(db(), w.ctx.teacherA, key5A(), w.ids.concept!))
        .mistakes,
    ).toBe(0);
    const after = (await getConceptInsight(
      db(),
      w.ctx.teacherA,
      key5A(),
      w.ids.concept!,
    ))!;
    expect(after.summaries.map((s) => [s.status, s.pattern])).toEqual([
      ["confirmed", "Changing only the top number of the fraction."],
      ["dismissed", "2 children answered “2/6” to “3/6 = ___”."],
    ]);
  });
});

describe("Phase 63: checks, observations and retention checks", () => {
  it("records a check and an observation; a withdrawn piece no longer counts; evidence never changes", async () => {
    const before = (await getConceptInsight(
      db(),
      w.ctx.teacherA,
      key5A(),
      w.ids.concept!,
    ))!.totalEvidence;
    await recordCheck(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      conceptId: w.ids.concept!,
      enrollmentId: w.ids.enrollmentA!,
      kind: "application_check",
      result: "understood",
    });
    const { evidenceId } = await recordObservation(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      enrollmentId: w.ids.enrollmentA!,
      conceptId: w.ids.concept!,
      observedOn: w.today,
      note: "Folded the strip and explained halves to a neighbour.",
      result: "understood",
    });
    let page = (await getConceptInsight(
      db(),
      w.ctx.teacherA,
      key5A(),
      w.ids.concept!,
    ))!;
    expect(page.totalEvidence).toBe(before + 2);
    expect(page.children[0]!.judgement.state).toBe("understood");
    await withdrawEvidence(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      evidenceId: evidenceId!,
      reason: "Written for the wrong child",
    });
    page = (await getConceptInsight(
      db(),
      w.ctx.teacherA,
      key5A(),
      w.ids.concept!,
    ))!;
    expect(page.totalEvidence).toBe(before + 1);
    await expect(
      w.sql("update assessment_evidence set result = 'not_yet' where id = $1", [
        evidenceId,
      ]),
    ).rejects.toThrow(/withdrawn once/);
    await expect(
      w.sql("delete from assessment_evidence where id = $1", [evidenceId]),
    ).rejects.toThrow(/kept/);
    // A child of another class is refused; a teacher of another class too.
    await expect(
      recordCheck(db(), w.ctx.teacherA, {
        groupKey: key5A(),
        conceptId: w.ids.concept!,
        enrollmentId: w.ids.enrollment5B!,
        kind: "explanation_check",
        result: "understood",
      }),
    ).rejects.toBeInstanceOf(InsightNotFoundError);
    await expect(
      recordObservation(db(), w.ctx.teacherB, {
        groupKey: key5A(),
        enrollmentId: w.ids.enrollmentA!,
        conceptId: w.ids.concept!,
        observedOn: w.today,
        note: "Something",
      }),
    ).rejects.toBeInstanceOf(InsightNotFoundError);
  });

  it("the job makes a retention check due days after teaching, once; the teacher records it", async () => {
    expect(await scheduleRetentionChecks(db())).toBe(1);
    expect(await scheduleRetentionChecks(db())).toBe(0);
    const due = await listDueRetentionChecks(db(), w.ctx.teacherA);
    expect(due.map((d) => [d.conceptTitle, d.dueOn])).toEqual([
      ["Equivalent fractions", shiftDay(w.today, -2)],
    ]);
    expect(await listDueRetentionChecks(db(), w.ctx.teacherB)).toEqual([]);
    const result = await recordRetentionCheck(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      checkId: due[0]!.id,
      results: [
        { enrollmentId: w.ids.enrollmentA!, result: "understood" },
        { enrollmentId: w.ids.enrollmentB!, result: "partly" },
        { enrollmentId: w.ids.enrollmentC!, result: "" },
      ],
    });
    expect(result.recorded).toBe(2);
    await expect(
      recordRetentionCheck(db(), w.ctx.teacherA, {
        groupKey: key5A(),
        checkId: due[0]!.id,
        results: [{ enrollmentId: w.ids.enrollmentC!, result: "understood" }],
      }),
    ).rejects.toBeInstanceOf(InsightStateError);
    expect(await listDueRetentionChecks(db(), w.ctx.teacherA)).toEqual([]);
  });
});

describe("Phase 63: one student's concepts, the assistant summary and isolation", () => {
  it("shows a student's concepts with evidence and context to their teacher only", async () => {
    const view = (await getStudentConcepts(
      db(),
      w.ctx.teacherA,
      w.ids.enrollmentB!,
    ))!;
    expect(view.fullName).toBe("Bilal Qureshi");
    expect(
      view.concepts.map((c) => [c.conceptTitle, c.judgement.state]),
    ).toEqual([["Equivalent fractions", "may_need_help"]]);
    expect(view.context.attendance).toEqual({
      present: 0,
      absent: 0,
      late: 0,
      leave: 0,
    });
    expect(
      await getStudentConcepts(db(), w.ctx.teacherB, w.ids.enrollmentB!),
    ).toBeNull();
    // Another institute's switch is off here; with it on, it still finds nothing (below).
    await expect(
      getStudentConcepts(db(), w.ctx.ownerBeta, w.ids.enrollmentB!),
    ).rejects.toBeInstanceOf(FeatureOffError);
    const summary = await summariseGroupConcepts(db(), w.ctx.teacherA, key5A());
    expect(summary).toEqual([
      expect.objectContaining({
        conceptTitle: "Equivalent fractions",
        enoughEvidence: true,
        mayNeedHelp: 2,
      }),
    ]);
  });

  it("another institute sees nothing", async () => {
    await w.sql(
      "insert into institute_feature_flags (tenant_id, key, enabled, changed_by_user_id) values ($1, 'education.insights', true, $2)",
      [w.ids.beta, w.ctx.ownerBeta.userId],
    );
    expect(
      await getConceptInsight(db(), w.ctx.ownerBeta, key5A(), w.ids.concept!),
    ).toBeNull();
    expect(await listInsightChoices(db(), w.ctx.ownerBeta)).toEqual([]);
    expect(
      await getStudentConcepts(db(), w.ctx.ownerBeta, w.ids.enrollmentB!),
    ).toBeNull();
  });

  it("evidence made from practice goes with its attempt under the retention rule", async () => {
    await setRetentionMonths(db(), w.ctx.owner, 1);
    const later = new Date(Date.now() + 40 * 24 * 3600 * 1000);
    await purgeExpiredAttempts(db(), later);
    const left = await w.sql<{ evidence_type: string }>(
      "select evidence_type from assessment_evidence where tenant_id = $1 order by evidence_type",
      [w.ids.alpha],
    );
    expect(left.map((r) => r.evidence_type)).toEqual([
      "application_check",
      "delayed_retention",
      "delayed_retention",
      "teacher_observation",
    ]);
  });
});
