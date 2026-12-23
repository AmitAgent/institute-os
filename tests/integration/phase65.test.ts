import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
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
  addPlanItem,
  closePlanItem,
  computeMeasurements,
  createEvaluation,
  createReport,
  enterMeasurement,
  feedbackFormFor,
  finaliseReport,
  getEvaluation,
  getFeedbackSummaries,
  getReport,
  ImpactInputError,
  ImpactNotFoundError,
  ImpactStateError,
  listEvaluations,
  openFeedbackForm,
  planFromReport,
  startEvaluation,
  submitFeedback,
  updateEvaluation,
  updateReport,
} from "@/modules/education/impact";
import { downloadImpactReport } from "@/modules/education/impact-pdf";
import { recordCheck } from "@/modules/education/insights";
import { confirmLessonRecord, recordLesson } from "@/modules/education/lessons";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import { setFeatureFlag } from "@/modules/operations/feature-flags";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 65 (ADR-0070): the impact pilot. Owner only; cohort and measures change after the start only with a recorded
 * reason; numbers come only from records (computed) or a named dated record (entered); small feedback groups are not
 * shown; a report cannot be saved without "what did not improve"; the export is audited; another institute sees
 * nothing.
 */
let w: EducationWorld;
const key5A = () => `section:${w.ids.sec5A}`;
const key5B = () => `section:${w.ids.sec5B}`;
const db = () => w.handle.db;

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

const input = () => ({
  title: "Practice and insights in 5A",
  question:
    "Do pupils in 5A explain fractions better after a term of practice?",
  design: "before_after" as const,
  groups: [key5A()],
  measures: [
    "check_understood_share",
    "lesson_records_per_week",
    "lesson_record_minutes",
    "teacher_concept_confidence",
  ] as (
    | "check_understood_share"
    | "lesson_records_per_week"
    | "lesson_record_minutes"
    | "teacher_concept_confidence"
  )[],
  baselineFrom: shiftDay(w.today, -60),
  baselineTo: shiftDay(w.today, -31),
  followUpFrom: shiftDay(w.today, -14),
  followUpTo: shiftDay(w.today, 14),
});

beforeAll(async () => {
  w = await educationWorld("p65");
  await w.enable(
    "education.lessons",
    "education.concepts",
    "education.activities",
    "education.practice",
    "education.insights",
    "education.impact",
  );
  const { id } = await recordLesson(db(), w.ctx.teacherA, {
    groupKey: key5A(),
    subjectId: w.ids.maths!,
    taughtOn: shiftDay(w.today, -2),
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
  const enrollments = [w.ids.enrollmentA!];
  for (const name of [
    "Bilal Qureshi",
    "Chitra Menon",
    "Esha Rao",
    "Farhan Ali",
  ])
    enrollments.push(await addStudent(name, "sec5A"));
  // Five explanation checks in the follow-up window: four understood.
  for (const [i, enrollmentId] of enrollments.entries())
    await recordCheck(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      conceptId: w.ids.concept,
      enrollmentId,
      kind: "explanation_check",
      result: i === 4 ? "not_yet" : "understood",
    });
}, 300_000);
afterAll(async () => {
  await w?.close();
});

describe("Phase 65: evaluations", () => {
  it("only the owner sets one up; windows are checked; the switch and the institute are respected", async () => {
    await expect(
      createEvaluation(db(), w.ctx.principal, input()),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      createEvaluation(db(), w.ctx.teacherA, input()),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await expect(
      createEvaluation(db(), w.ctx.ownerBeta, input()),
    ).rejects.toBeInstanceOf(FeatureOffError);
    await expect(
      createEvaluation(db(), w.ctx.owner, {
        ...input(),
        followUpFrom: shiftDay(w.today, -40),
      }),
    ).rejects.toBeInstanceOf(ImpactInputError);
    await expect(
      createEvaluation(db(), w.ctx.owner, {
        ...input(),
        groups: ["section:00000000-0000-4000-8000-000000000000"],
      }),
    ).rejects.toBeInstanceOf(ImpactInputError);
    const { id } = await createEvaluation(db(), w.ctx.owner, input());
    w.ids.evaluation = id;
    expect(await listEvaluations(db(), w.ctx.owner)).toMatchObject([
      { id, status: "draft", measurements: 0 },
    ]);
  });

  it("after the start the cohort and measures change only with a recorded reason; windows never", async () => {
    // Numbers wait for the start.
    await expect(
      computeMeasurements(db(), w.ctx.owner, w.ids.evaluation!, "baseline"),
    ).rejects.toBeInstanceOf(ImpactStateError);
    await startEvaluation(db(), w.ctx.owner, w.ids.evaluation!);
    await expect(
      updateEvaluation(db(), w.ctx.owner, w.ids.evaluation!, {
        ...input(),
        groups: [key5A(), key5B()],
      }),
    ).rejects.toBeInstanceOf(ImpactStateError);
    await updateEvaluation(db(), w.ctx.owner, w.ids.evaluation!, {
      ...input(),
      groups: [key5A(), key5B()],
      reason: "5B joined the pilot after the staff meeting",
    });
    await updateEvaluation(db(), w.ctx.owner, w.ids.evaluation!, {
      ...input(),
      reason: "5B left again: its teacher is on leave",
    });
    const detail = await getEvaluation(db(), w.ctx.owner, w.ids.evaluation!);
    expect(detail!.cohort.groups).toEqual([key5A()]);
    expect(detail!.changes.map((c) => c.reason)).toEqual([
      "5B left again: its teacher is on leave",
      "5B joined the pilot after the staff meeting",
    ]);
    // The database holds the same rule whatever the code does.
    await expect(
      w.sql(
        `update impact_evaluations set measures = '["lesson_record_minutes"]'::jsonb where id = $1`,
        [w.ids.evaluation],
      ),
    ).rejects.toThrow(/recorded reason/);
    await expect(
      w.sql(
        "update impact_evaluations set follow_up_to = follow_up_to + 1 where id = $1",
        [w.ids.evaluation],
      ),
    ).rejects.toThrow(/fixed once the evaluation has started/);
    await expect(
      w.sql("delete from impact_evaluations where id = $1", [w.ids.evaluation]),
    ).rejects.toThrow(/kept/);
  });
});

describe("Phase 65: numbers from recorded data only", () => {
  it("computes measures from the records, enters the rest from a named record, and keeps every earlier number", async () => {
    expect(
      await computeMeasurements(
        db(),
        w.ctx.owner,
        w.ids.evaluation!,
        "baseline",
      ),
    ).toEqual({ recorded: 3 });
    expect(
      await computeMeasurements(
        db(),
        w.ctx.owner,
        w.ids.evaluation!,
        "follow_up",
      ),
    ).toEqual({ recorded: 3 });
    await enterMeasurement(db(), w.ctx.owner, w.ids.evaluation!, {
      measure: "lesson_record_minutes",
      phase: "baseline",
      value: 12,
      sampleSize: 15,
      source: "Baseline sheet #1, 5 teachers on 3 days, 2026-10-12",
    });
    await expect(
      enterMeasurement(db(), w.ctx.owner, w.ids.evaluation!, {
        measure: "check_understood_share",
        phase: "baseline",
        value: 90,
        source: "a guess",
      }),
    ).rejects.toBeInstanceOf(ImpactInputError);
    await expect(
      enterMeasurement(db(), w.ctx.owner, w.ids.evaluation!, {
        measure: "lesson_record_minutes",
        phase: "follow_up",
        value: 2,
        source: "",
      }),
    ).rejects.toBeInstanceOf(ImpactInputError);
    const detail = await getEvaluation(db(), w.ctx.owner, w.ids.evaluation!);
    const pick = (measure: string, phase: string) =>
      detail!.measurements.find(
        (m) => m.measure === measure && m.phase === phase,
      );
    expect(pick("check_understood_share", "baseline")).toMatchObject({
      value: null,
      missingReason: "no_data",
      source: "computed:check_understood_share",
    });
    expect(pick("check_understood_share", "follow_up")).toMatchObject({
      value: 80,
      sampleSize: 5,
    });
    expect(pick("lesson_records_per_week", "follow_up")!.sampleSize).toBe(1);
    expect(pick("teacher_concept_confidence", "follow_up")).toMatchObject({
      value: null,
      missingReason: "no_data",
    });
    expect(pick("lesson_record_minutes", "baseline")).toMatchObject({
      value: 12,
      source: "entered: Baseline sheet #1, 5 teachers on 3 days, 2026-10-12",
    });
    // Recomputing supersedes; nothing is lost.
    await computeMeasurements(
      db(),
      w.ctx.owner,
      w.ids.evaluation!,
      "follow_up",
    );
    const [counts] = await w.sql<{ all: number; current: number }>(
      "select count(*)::int as all, count(*) filter (where superseded_at is null)::int as current from impact_measurements where evaluation_id = $1",
      [w.ids.evaluation],
    );
    expect(counts).toEqual({ all: 10, current: 7 });
    await expect(
      w.sql(
        "update impact_measurements set value = 99 where evaluation_id = $1",
        [w.ids.evaluation],
      ),
    ).rejects.toThrow(/superseded/);
    await expect(
      w.sql("delete from impact_measurements where evaluation_id = $1", [
        w.ids.evaluation,
      ]),
    ).rejects.toThrow(/kept/);
  });
});

describe("Phase 65: anonymous feedback, small groups suppressed", () => {
  it("a teacher of a pilot class answers once; another class's teacher cannot; one answer is not shown", async () => {
    const { id: formId } = await openFeedbackForm(
      db(),
      w.ctx.owner,
      w.ids.evaluation!,
      { audience: "teacher", phase: "follow_up" },
    );
    w.ids.form = formId;
    expect(
      await feedbackFormFor(db(), w.ctx.teacherB, formId, "teacher"),
    ).toBeNull();
    await expect(
      submitFeedback(db(), w.ctx.teacherB, formId, "teacher", {
        answers: [4, 4, 4],
      }),
    ).rejects.toBeInstanceOf(ImpactNotFoundError);
    await submitFeedback(db(), w.ctx.teacherA, formId, "teacher", {
      answers: [4, 3, 5],
      comment: "The open answers took time to rate.",
    });
    await expect(
      submitFeedback(db(), w.ctx.teacherA, formId, "teacher", {
        answers: [1, 1, 1],
      }),
    ).rejects.toBeInstanceOf(ImpactStateError);
    const [stored] = await w.sql<Record<string, unknown>>(
      "select * from impact_feedback_responses where form_id = $1",
      [formId],
    );
    expect(JSON.stringify(stored)).not.toContain(w.ctx.teacherA.membershipId);
    expect(JSON.stringify(stored)).not.toContain(w.ctx.teacherA.userId);
    const [summary] = (await getFeedbackSummaries(
      db(),
      w.ctx.owner,
      w.ids.evaluation!,
    ))!;
    expect(summary).toMatchObject({
      total: 1,
      overall: null,
      hiddenResponses: 1,
      groups: [{ means: null, comments: [] }],
    });
    // The measure built on it records "too few", never the one teacher's answer.
    await computeMeasurements(
      db(),
      w.ctx.owner,
      w.ids.evaluation!,
      "follow_up",
    );
    const detail = await getEvaluation(db(), w.ctx.owner, w.ids.evaluation!);
    expect(
      detail!.measurements.find(
        (m) =>
          m.measure === "teacher_concept_confidence" && m.phase === "follow_up",
      ),
    ).toMatchObject({ value: null, missingReason: "too_few", sampleSize: 1 });
  });
});

describe("Phase 65: the honest report and the plan", () => {
  it("cannot be saved without what did not improve; uses only the recorded numbers; final is final", async () => {
    const words = {
      improved: "Explanation checks: 80% understood in the follow-up.",
      notImproved: "",
      uncertain: "The baseline has no checks to compare with.",
      limits: "One class, one term, no comparison group.",
    };
    await expect(
      createReport(db(), w.ctx.owner, w.ids.evaluation!, words),
    ).rejects.toBeInstanceOf(ImpactInputError);
    await expect(
      w.sql(
        "insert into impact_reports (tenant_id, evaluation_id, numbers, improved, not_improved, uncertain, limits, created_by_user_id, updated_by_user_id) values ($1, $2, '{}'::jsonb, 'x', '  ', 'x', 'x', $3, $3)",
        [w.ids.alpha, w.ids.evaluation, w.ctx.owner.userId],
      ),
    ).rejects.toThrow(/impact_reports_not_improved_required/);
    const { id } = await createReport(db(), w.ctx.owner, w.ids.evaluation!, {
      ...words,
      notImproved:
        "Minutes to record a lesson were not measured again.\nThe teacher form had too few answers.",
      uptimePercent: "99.5",
    });
    w.ids.report = id;
    const report = await getReport(db(), w.ctx.owner, id);
    const current = (await getEvaluation(db(), w.ctx.owner, w.ids.evaluation!))!
      .measurements;
    // Every number in the report is a recorded measurement, as it was recorded.
    const inReport = report!.numbers.measures.flatMap((m) =>
      m.rows.map((r) => ({ measure: m.measure, ...r })),
    );
    expect(inReport).toHaveLength(current.length);
    for (const r of inReport)
      expect(current).toContainEqual(
        expect.objectContaining({
          measure: r.measure,
          phase: r.phase,
          arm: r.arm,
          value: r.value,
          source: r.source,
        }),
      );
    expect(report!.numbers.reliability).toMatchObject({
      uptimePercent: 99.5,
      supportRequests: null,
      failedJobs: 0,
    });
    expect(report!.numbers.feedback[0]).toMatchObject({ overall: null });
    await updateReport(db(), w.ctx.owner, id, {
      ...words,
      notImproved: "Minutes to record a lesson were not measured again.",
    });
    await finaliseReport(db(), w.ctx.owner, id);
    await expect(
      updateReport(db(), w.ctx.owner, id, { ...words, notImproved: "x" }),
    ).rejects.toBeInstanceOf(ImpactStateError);
    await expect(
      computeMeasurements(db(), w.ctx.owner, w.ids.evaluation!, "follow_up"),
    ).rejects.toBeInstanceOf(ImpactStateError);
    await expect(
      w.sql("update impact_reports set limits = 'changed' where id = $1", [id]),
    ).rejects.toThrow(/final report/);
  });

  it("exports the PDF for the owner only, audited", async () => {
    const pdf = await downloadImpactReport(db(), w.ctx.owner, w.ids.report!);
    expect(pdf!.bytes.subarray(0, 4).toString()).toBe("%PDF");
    const [audit] = await w.sql<{ n: number }>(
      "select count(*)::int as n from audit_logs where action = 'impact_report.exported' and resource_id = $1",
      [w.ids.report],
    );
    expect(audit!.n).toBe(1);
    await expect(
      downloadImpactReport(db(), w.ctx.principal, w.ids.report!),
    ).rejects.toBeInstanceOf(AccessDeniedError);
  });

  it("makes the improvement plan from the report, with owners and dates", async () => {
    expect(await planFromReport(db(), w.ctx.owner, w.ids.report!)).toEqual({
      created: 1,
    });
    await addPlanItem(db(), w.ctx.owner, w.ids.report!, {
      title: "Time five lesson records again in March",
      ownerMembershipId: w.ctx.teacherA.membershipId,
      dueOn: shiftDay(w.today, 60),
    });
    const report = await getReport(db(), w.ctx.owner, w.ids.report!);
    expect(report!.plan.map((p) => [p.title, p.dueOn])).toEqual([
      [
        "Minutes to record a lesson were not measured again.",
        shiftDay(w.today, 30),
      ],
      ["Time five lesson records again in March", shiftDay(w.today, 60)],
    ]);
    await closePlanItem(db(), w.ctx.owner, report!.plan[0]!.id, {
      status: "done",
      note: "Timed in the staff meeting",
    });
    await expect(
      closePlanItem(db(), w.ctx.owner, report!.plan[0]!.id, {
        status: "dropped",
      }),
    ).rejects.toBeInstanceOf(ImpactStateError);
  });

  it("another institute sees nothing", async () => {
    await setFeatureFlag(db(), w.ctx.ownerBeta, {
      key: "education.lessons",
      enabled: true,
    });
    for (const key of [
      "education.concepts",
      "education.activities",
      "education.practice",
      "education.insights",
      "education.impact",
    ] as const)
      await setFeatureFlag(db(), w.ctx.ownerBeta, { key, enabled: true });
    expect(await listEvaluations(db(), w.ctx.ownerBeta)).toEqual([]);
    expect(
      await getEvaluation(db(), w.ctx.ownerBeta, w.ids.evaluation!),
    ).toBeNull();
    expect(await getReport(db(), w.ctx.ownerBeta, w.ids.report!)).toBeNull();
    expect(
      await downloadImpactReport(db(), w.ctx.ownerBeta, w.ids.report!),
    ).toBeNull();
    await expect(
      startEvaluation(db(), w.ctx.ownerBeta, w.ids.evaluation!),
    ).rejects.toBeInstanceOf(ImpactNotFoundError);
  });
});
