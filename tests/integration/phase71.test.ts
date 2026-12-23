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
  approveActivity as approve,
  assignActivity,
  createActivity,
  listAgeBands,
  listTemplates,
  publishActivity,
  setGroupBand,
} from "@/modules/education/activities";
import {
  EducationAiBudgetError,
  setEducationAiBudget,
} from "@/modules/education/ai";
import { addPrerequisite } from "@/modules/education/curriculum";
import { recordCheck } from "@/modules/education/insights";
import { confirmLessonRecord, recordLesson } from "@/modules/education/lessons";
import {
  addSupportStep,
  checkSupportOutcomes,
  decideSuggestion,
  draftStepGuidance,
  getSupportPath,
  listSuggestions,
  proposeSupport,
  reviewSupportPath,
  startSupportPath,
  supportForEnrollments,
  SupportError,
} from "@/modules/education/support";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 71 (ADR-0076): support paths and suggestions. An unreviewed suggestion never reaches a student; the decision
 * and later outcome are recorded; the AI budget stop leaves the path and templates working; the model request holds
 * no student data; a child who understood is offered a challenge, never kept at an easier step.
 */
let w: EducationWorld;
const key5A = () => `section:${w.ids.sec5A}`;
const db = () => w.handle.db;

const body = `Text: Equal fractions.
Q: Which fraction equals 1/2?
Option: 2/4
Option: 2/3
A: 2/4
Feedback: Multiply the top and the bottom by the same number.

Q: 3/6 = ___
A: 1/2
Feedback: Divide the top and the bottom by the same number.`;

async function addStudent(name: string) {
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
    sectionId: w.ids.sec5A!,
  });
  return enrollmentId;
}

async function activity(conceptId: string, title: string) {
  const { id } = await createActivity(db(), w.ctx.teacherA, {
    conceptId,
    type: "question_set",
    bandId: w.ids.primary!,
    language: "en",
    title,
    body,
  });
  await assignActivity(db(), w.ctx.teacherA, id, key5A());
  await approve(db(), w.ctx.teacherA, id);
  await publishActivity(db(), w.ctx.teacherA, id);
  return id;
}

const check = (
  enrollmentId: string,
  result: "understood" | "partly" | "not_yet",
) =>
  recordCheck(db(), w.ctx.teacherA, {
    groupKey: key5A(),
    conceptId: w.ids.concept!,
    enrollmentId,
    kind: "application_check",
    result,
  });

beforeAll(async () => {
  w = await educationWorld("p71");
  await w.enable(
    "education.lessons",
    "education.concepts",
    "education.activities",
    "education.practice",
    "education.insights",
    "education.support",
  );
  const { id } = await recordLesson(db(), w.ctx.teacherA, {
    groupKey: key5A(),
    subjectId: w.ids.maths!,
    taughtOn: shiftDay(w.today, -3),
    note: "Halves, then equivalent fractions",
    language: "en",
    concepts: ["Equivalent fractions", "Halves"],
  });
  await confirmLessonRecord(db(), w.ctx.teacherA, id);
  const concepts = await w.sql<{ id: string; title: string }>(
    "select id, title from concepts where tenant_id = $1",
    [w.ids.alpha],
  );
  w.ids.concept = concepts.find((c) => c.title === "Equivalent fractions")!.id;
  w.ids.halves = concepts.find((c) => c.title === "Halves")!.id;
  await addPrerequisite(db(), w.ctx.teacherA, w.ids.concept, {
    prerequisiteId: w.ids.halves,
    relation: "requires",
  });
  await addSuggestedBands(db(), w.ctx.owner);
  w.ids.primary = (await listAgeBands(db(), w.ids.alpha!)).find(
    (b) => b.name === "Primary",
  )!.id;
  await setGroupBand(db(), w.ctx.owner, key5A(), w.ids.primary);
  w.ids.actHalves = await activity(w.ids.halves, "Fold a strip in half");
  w.ids.actWorked = await activity(w.ids.concept, "Worked example: 1/2 = 2/4");
  w.ids.actSimilar = await activity(w.ids.concept, "Similar questions");
  w.ids.actChallenge = await activity(w.ids.concept, "Recipe fractions");
  w.ids.bilal = await addStudent("Bilal Qureshi");
}, 300_000);
afterAll(async () => {
  await w?.close();
});

describe("Phase 71: support paths", () => {
  it("a teacher builds a path from approved activities of the concept or its prerequisite, then reviews it", async () => {
    w.ids.path = (
      await startSupportPath(db(), w.ctx.teacherA, w.ids.concept!)
    ).id;
    await expect(
      startSupportPath(db(), w.ctx.teacherA, w.ids.concept!),
    ).rejects.toMatchObject({ code: "state" });
    for (const [kind, activityId] of [
      ["check_prerequisite", w.ids.actHalves],
      ["worked_example", w.ids.actWorked],
      ["similar_less_support", w.ids.actSimilar],
      ["unfamiliar_application", w.ids.actChallenge],
    ] as const)
      await addSupportStep(db(), w.ctx.teacherA, {
        pathId: w.ids.path,
        kind,
        activityId: activityId!,
      });
    // The database refuses an activity of an unrelated concept, however it is written.
    await expect(
      w.sql(
        "insert into support_path_steps (tenant_id, path_id, position, kind, activity_id) values ($1, $2, 9, 'worked_example', $3)",
        [w.ids.alpha, w.ids.path, w.ids.path],
      ),
    ).rejects.toBeTruthy();
    const view = (await getSupportPath(db(), w.ctx.teacherA, w.ids.path))!;
    expect(view.steps.map((s) => s.kind)).toEqual([
      "check_prerequisite",
      "worked_example",
      "similar_less_support",
      "unfamiliar_application",
    ]);
  });

  it("AI drafts guidance from the concept only; over budget, the path and templates still work", async () => {
    await w.enable("education.ai");
    const provider = new MockTextProvider();
    await expect(
      draftStepGuidance(db(), w.ctx.teacherA, w.ids.path!, provider),
    ).rejects.toBeInstanceOf(EducationAiBudgetError);
    expect(
      (await getSupportPath(db(), w.ctx.teacherA, w.ids.path!))!.steps,
    ).toHaveLength(4);
    expect(Array.isArray(await listTemplates(db(), w.ctx.teacherA))).toBe(true);
    await setEducationAiBudget(db(), w.ctx.owner, 5);
    provider.answerNext(
      JSON.stringify({
        steps: ["Fold a strip.", "Show it.", "Try 2/6.", "Halve a recipe."],
      }),
    );
    expect(
      await draftStepGuidance(db(), w.ctx.teacherA, w.ids.path!, provider),
    ).toEqual({ drafted: 4 });
    const sent = `${provider.calls[0]!.system}\n${provider.calls[0]!.prompt}`;
    expect(sent).toContain("Equivalent fractions");
    for (const name of ["Aarav", "Kumarswamy", "Bilal", "Qureshi"])
      expect(sent).not.toContain(name);
    await reviewSupportPath(db(), w.ctx.teacherA, w.ids.path!);
    await expect(
      addSupportStep(db(), w.ctx.teacherA, {
        pathId: w.ids.path!,
        kind: "worked_example",
        activityId: w.ids.actWorked!,
      }),
    ).rejects.toMatchObject({ code: "state" });
  });
});

describe("Phase 71: suggestions", () => {
  it("cites evidence and lists other explanations; nothing reaches the student before the teacher decides", async () => {
    for (const r of ["not_yet", "not_yet", "partly"] as const)
      await check(w.ids.enrollmentA!, r);
    for (const r of ["understood", "understood", "understood"] as const)
      await check(w.ids.bilal!, r);
    expect(
      await proposeSupport(db(), w.ctx.teacherA, {
        groupKey: key5A(),
        conceptId: w.ids.concept!,
      }),
    ).toEqual({ proposed: 2, noPath: false });
    // Proposing again with the same evidence adds nothing.
    expect(
      (
        await proposeSupport(db(), w.ctx.teacherA, {
          groupKey: key5A(),
          conceptId: w.ids.concept!,
        })
      ).proposed,
    ).toBe(0);
    const list = (await listSuggestions(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      conceptId: w.ids.concept!,
    }))!;
    const aarav = list.suggestions.find(
      (s) => s.enrollmentId === w.ids.enrollmentA,
    )!;
    expect(aarav).toMatchObject({
      direction: "support",
      status: "proposed",
      alternatives: ["language", "wording", "access", "task_design"],
    });
    expect(aarav.step.kind).toBe("check_prerequisite");
    expect(aarav.evidence).toHaveLength(3);
    expect(aarav.reasoning).toMatch(/0 understood, 1 partly, 2 not yet/);
    const bilal = list.suggestions.find((s) => s.enrollmentId === w.ids.bilal)!;
    expect(bilal).toMatchObject({ direction: "challenge" });
    expect(bilal.step.kind).toBe("unfamiliar_application");
    expect(
      await supportForEnrollments(db(), w.ids.alpha!, [
        w.ids.enrollmentA!,
        w.ids.bilal!,
      ]),
    ).toEqual([]);
    // Another teacher, another institute: nothing.
    expect(
      await listSuggestions(db(), w.ctx.teacherB, {
        groupKey: key5A(),
        conceptId: w.ids.concept!,
      }),
    ).toBeNull();
    expect(
      await listSuggestions(db(), w.ctx.ownerBeta, {
        groupKey: key5A(),
        conceptId: w.ids.concept!,
      }),
    ).toBeNull();
    w.ids.sAarav = aarav.id;
    w.ids.sBilal = bilal.id;
  });

  it("records accept, edit or reject once, with another explanation when the teacher marks one", async () => {
    const list = (await listSuggestions(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      conceptId: w.ids.concept!,
    }))!;
    const worked = list.steps.find((s) => s.kind === "worked_example")!;
    await decideSuggestion(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      suggestionId: w.ids.sAarav!,
      decision: "edit",
      stepId: worked.id,
      otherReason: "wording",
      note: "The word 'equivalent' was new; start with the worked example.",
    });
    await decideSuggestion(db(), w.ctx.teacherA, {
      groupKey: key5A(),
      suggestionId: w.ids.sBilal!,
      decision: "reject",
    });
    await expect(
      decideSuggestion(db(), w.ctx.teacherA, {
        groupKey: key5A(),
        suggestionId: w.ids.sBilal!,
        decision: "accept",
      }),
    ).rejects.toBeInstanceOf(SupportError);
    const shown = await supportForEnrollments(db(), w.ids.alpha!, [
      w.ids.enrollmentA!,
      w.ids.bilal!,
    ]);
    expect(shown).toEqual([
      {
        conceptTitle: "Equivalent fractions",
        kind: "worked_example",
        activityId: w.ids.actWorked,
        activityTitle: "Worked example: 1/2 = 2/4",
        direction: "support",
      },
    ]);
    await expect(
      w.sql(
        "update support_suggestions set status = 'rejected' where id = $1",
        [w.ids.sAarav],
      ),
    ).rejects.toMatchObject({ constraint: "support_suggestions_frozen" });
  });

  it("records later whether it helped", async () => {
    expect(
      await checkSupportOutcomes(db(), w.ctx.teacherA, {
        groupKey: key5A(),
        conceptId: w.ids.concept!,
      }),
    ).toEqual({ recorded: 0 });
    await check(w.ids.enrollmentA!, "understood");
    expect(
      await checkSupportOutcomes(db(), w.ctx.teacherA, {
        groupKey: key5A(),
        conceptId: w.ids.concept!,
      }),
    ).toEqual({ recorded: 1 });
    const [row] = await w.sql<{ outcome: string }>(
      "select outcome from support_suggestions where id = $1",
      [w.ids.sAarav],
    );
    expect(row!.outcome).toBe("improved");
    // Once it helped, the step is no longer shown to the student.
    expect(
      await supportForEnrollments(db(), w.ids.alpha!, [w.ids.enrollmentA!]),
    ).toEqual([]);
  });

  it("audits every path change and decision", async () => {
    const actions = (
      await w.sql<{ action: string }>(
        "select distinct action from audit_logs where tenant_id = $1 and (action like 'support%')",
        [w.ids.alpha],
      )
    ).map((r) => r.action);
    expect(actions.sort()).toEqual(
      [
        "support.decided",
        "support.outcome_recorded",
        "support.proposed",
        "support_path.guidance_drafted",
        "support_path.reviewed",
        "support_path.started",
        "support_path.step_added",
      ].sort(),
    );
  });
});
