import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MockTextProvider } from "@/integrations/ai-providers/mock";
import { setEducationAiBudget } from "@/modules/education/ai";
import {
  ActivityInputError,
  ActivityNotFoundError,
  ActivityStateError,
  addSuggestedBands,
  approveActivity,
  archiveActivity,
  assignActivity,
  createActivity,
  createTemplate,
  draftActivity,
  getActivity,
  listActivitiesForGroups,
  listAgeBands,
  previewActivity,
  publishActivity,
  setGroupBand,
  unassignActivity,
  updateActivity,
} from "@/modules/education/activities";
import { downloadWorksheet } from "@/modules/education/activity-pdf";
import {
  addObjective,
  createReference,
  publishReference,
  ReferenceUseStateError,
} from "@/modules/education/curriculum";
import { confirmLessonRecord, recordLesson } from "@/modules/education/lessons";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 61 (ADR-0066): teacher-reviewed learning activities. Unapproved activities never reach students; a class of
 * another age band is refused (service and database); an AI draft is traceable to its inputs and its request holds no
 * student data; published activities are frozen.
 */
let w: EducationWorld;
const key5A = () => `section:${w.ids.sec5A}`;
const key5B = () => `section:${w.ids.sec5B}`;
const students5A = () => ({ sectionIds: [w.ids.sec5A!], batchIds: [] });

const questions = `Text: Find fractions equal to one half.
Q: Which fraction equals 1/2?
Option: 2/4
Option: 2/3
A: 2/4
Hint: Fold a strip in half, then fold it again.
Feedback: You may have changed only the top number; multiply the top and bottom by the same number.

Q: 3/6 = ___
A: 1/2
Feedback: Divide the top and the bottom by the same number until you cannot any more.`;

beforeAll(async () => {
  w = await educationWorld("p61");
  await w.enable("education.lessons", "education.concepts");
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
  w.ids.objective = (
    await addObjective(w.handle.db, w.ctx.teacherA, w.ids.concept, {
      statement: "Show that two fractions name the same amount",
      evidenceType: "diagram",
    })
  ).id;
}, 240_000);
afterAll(async () => {
  await w?.close();
});

describe("Phase 61: age bands", () => {
  it("are configuration: switched on, set up by the owner, given to classes", async () => {
    await expect(
      addSuggestedBands(w.handle.db, w.ctx.owner),
    ).rejects.toBeInstanceOf(FeatureOffError);
    await w.enable("education.activities");
    await expect(
      addSuggestedBands(w.handle.db, w.ctx.teacherA),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    expect(await addSuggestedBands(w.handle.db, w.ctx.owner)).toBe(5);
    expect(await addSuggestedBands(w.handle.db, w.ctx.owner)).toBe(0);
    const bands = await listAgeBands(w.handle.db, w.ids.alpha!);
    w.ids.primary = bands.find((b) => b.name === "Primary")!.id;
    w.ids.middle = bands.find((b) => b.name === "Middle")!.id;
    expect(
      bands.find((b) => b.name === "Primary")!.questionTypes,
    ).not.toContain("worked_problem");
    await setGroupBand(w.handle.db, w.ctx.owner, key5A(), w.ids.primary);
    await setGroupBand(w.handle.db, w.ctx.owner, key5B(), w.ids.middle);
  });
});

describe("Phase 61: a teacher's activity", () => {
  it("is refused for a teacher of another subject and for question types the band does not allow", async () => {
    const input = {
      conceptId: w.ids.concept!,
      type: "question_set" as const,
      bandId: w.ids.primary!,
      language: "en" as const,
      title: "Equal fractions practice",
      body: questions,
    };
    await expect(
      createActivity(w.handle.db, w.ctx.teacherC, input),
    ).rejects.toBeInstanceOf(ActivityNotFoundError);
    await expect(
      createActivity(w.handle.db, w.ctx.teacherA, {
        ...input,
        body: `${questions}\n\nQ: Simplify 12/16, showing each step.\nType: worked_problem\nA: 3/4\nFeedback: Find a number that divides both 12 and 16, then divide again.`,
      }),
    ).rejects.toThrow(/does not use worked problem/);
    await expect(
      createActivity(w.handle.db, w.ctx.teacherA, {
        ...input,
        body: "Q: 1/2 = 2/4?\nA: True\nFeedback: Wrong",
      }),
    ).rejects.toBeInstanceOf(ActivityInputError);
    const { id } = await createActivity(w.handle.db, w.ctx.teacherA, {
      ...input,
      objectiveId: w.ids.objective,
    });
    w.ids.activity = id;
  });

  it("is refused for a class whose subject list leaves the subject out", async () => {
    const assign = () =>
      assignActivity(w.handle.db, w.ctx.teacherA, w.ids.activity!, key5A());
    await w.sql(
      `insert into class_subjects (tenant_id, class_id, subject_id, branch_program_id, branch_id)
       select c.tenant_id, c.id, u.id, c.branch_program_id, c.branch_id
       from school_sections s
       join school_classes c on c.id = s.class_id
       join subjects u on u.branch_program_id = c.branch_program_id
       where s.id = $1 and u.id <> $2 limit 1`,
      [w.ids.sec5A, w.ids.maths],
    );
    await expect(assign()).rejects.toThrow("does not study this subject");
    await w.sql(
      `delete from class_subjects where class_id =
         (select class_id from school_sections where id = $1)`,
      [w.ids.sec5A],
    );
    await assign();
  });

  it("never reaches students before a teacher approved and published it", async () => {
    await assignActivity(w.handle.db, w.ctx.teacherA, w.ids.activity!, key5A());
    expect(
      await listActivitiesForGroups(w.handle.db, w.ids.alpha!, students5A()),
    ).toEqual([]);
    await expect(
      publishActivity(w.handle.db, w.ctx.teacherA, w.ids.activity!),
    ).rejects.toBeInstanceOf(ActivityStateError);
    await expect(
      w.sql(
        "update learning_activities set status = 'published', published_by_user_id = $2, published_at = now() where id = $1",
        [w.ids.activity, w.ctx.teacherA.userId],
      ),
    ).rejects.toThrow(/approved by a teacher/);
    await approveActivity(w.handle.db, w.ctx.teacherA, w.ids.activity!);
    expect(
      await listActivitiesForGroups(w.handle.db, w.ids.alpha!, students5A()),
    ).toEqual([]);
    // Editing an approved activity sends it back to draft.
    await updateActivity(w.handle.db, w.ctx.teacherA, w.ids.activity!, {
      title: "Equal fractions practice",
      objectiveId: w.ids.objective,
      language: "en",
      body: questions,
    });
    expect(
      (await getActivity(w.handle.db, w.ctx.teacherA, w.ids.activity!))!.status,
    ).toBe("draft");
    await approveActivity(w.handle.db, w.ctx.teacherA, w.ids.activity!);
    await publishActivity(w.handle.db, w.ctx.teacherA, w.ids.activity!);
    const seen = await listActivitiesForGroups(
      w.handle.db,
      w.ids.alpha!,
      students5A(),
    );
    expect(seen).toHaveLength(1);
    expect(
      seen[0]!.content.questions!.every((q) => !q.answer && !q.feedback),
    ).toBe(true);
    expect(seen[0]!.text).not.toMatch(/Feedback|A: /);
    // 5B never sees an activity given to 5A.
    expect(
      await listActivitiesForGroups(w.handle.db, w.ids.alpha!, {
        sectionIds: [w.ids.sec5B!],
        batchIds: [],
      }),
    ).toEqual([]);
  });

  it("refuses a class of another age band, in the service, the database and the preview", async () => {
    const { id } = await createActivity(w.handle.db, w.ctx.coordinator, {
      conceptId: w.ids.concept!,
      type: "explanation",
      bandId: w.ids.primary!,
      language: "hinglish",
      title: "Barabar bhinn",
      body: "Text: Do bhinn barabar hote hain jab woh ek hi hissa dikhate hain.\nPoint: 1/2 aur 2/4 ek hi hissa hain.",
    });
    w.ids.explanation = id;
    await expect(
      assignActivity(w.handle.db, w.ctx.coordinator, id, key5B()),
    ).rejects.toThrow(/Middle band/);
    await expect(
      w.sql(
        "insert into activity_assignments (tenant_id, activity_id, section_id, created_by_user_id) values ($1, $2, $3, $4)",
        [w.ids.alpha, id, w.ids.sec5B, w.ctx.owner.userId],
      ),
    ).rejects.toThrow(/another age band/);
    // Teacher B teaches maths in 5B only: cannot give it to 5A.
    await expect(
      assignActivity(w.handle.db, w.ctx.teacherB, id, key5A()),
    ).rejects.toBeInstanceOf(ActivityNotFoundError);
    await expect(
      previewActivity(w.handle.db, w.ctx.teacherA, id, w.ids.middle!),
    ).rejects.toThrow(/Primary band/);
    const preview = await previewActivity(
      w.handle.db,
      w.ctx.teacherA,
      id,
      w.ids.primary!,
    );
    expect(preview.text).toContain("Point: 1/2 aur 2/4");
  });

  it("is frozen once published; archive only, and then students no longer see it", async () => {
    await expect(
      updateActivity(w.handle.db, w.ctx.teacherA, w.ids.activity!, {
        title: "Changed",
        language: "en",
        body: questions,
      }),
    ).rejects.toBeInstanceOf(ActivityStateError);
    await expect(
      w.sql("update learning_activities set title = 'Changed' where id = $1", [
        w.ids.activity,
      ]),
    ).rejects.toThrow(/cannot change/);
    await expect(
      unassignActivity(w.handle.db, w.ctx.teacherA, w.ids.activity!, key5A()),
    ).rejects.toBeInstanceOf(ActivityStateError);
    await expect(
      w.sql("delete from activity_assignments where activity_id = $1", [
        w.ids.activity,
      ]),
    ).rejects.toThrow(/fixed once it is published/);
    await expect(
      w.sql("delete from learning_activities where id = $1", [w.ids.activity]),
    ).rejects.toThrow(/never deleted/);
    await archiveActivity(w.handle.db, w.ctx.teacherA, w.ids.activity!);
    expect(
      await listActivitiesForGroups(w.handle.db, w.ids.alpha!, students5A()),
    ).toEqual([]);
  });

  it("prints a worksheet with Hindi text, with and without the answer key", async () => {
    const student = (await downloadWorksheet(
      w.handle.db,
      w.ctx.teacherA,
      w.ids.activity!,
      false,
    ))!;
    const teacher = (await downloadWorksheet(
      w.handle.db,
      w.ctx.teacherA,
      w.ids.activity!,
      true,
    ))!;
    expect(student.bytes.subarray(0, 4).toString()).toBe("%PDF");
    expect(teacher.bytes.length).toBeGreaterThan(student.bytes.length);
    expect(teacher.fileName).toBe("Equal-fractions-practice-teacher.pdf");
    const { id } = await createActivity(w.handle.db, w.ctx.teacherA, {
      conceptId: w.ids.concept!,
      type: "offline_worksheet",
      bandId: w.ids.primary!,
      language: "hi",
      title: "बराबर भिन्न",
      body: "Text: कागज़ की पट्टी को मोड़ें।\nMaterial: कागज़ की पट्टी\nQ: पट्टी को 4 बराबर भागों में मोड़ें। 2 भाग कितने हैं?\nA: 1/2\nFeedback: पट्टी खोलकर गिनें कि आधे में कितने भाग आते हैं।",
    });
    const hindi = (await downloadWorksheet(
      w.handle.db,
      w.ctx.teacherA,
      id,
      true,
    ))!;
    expect(hindi.bytes.subarray(0, 4).toString()).toBe("%PDF");
    expect(hindi.fileName).toBe("activity-teacher.pdf");
    expect(
      await downloadWorksheet(w.handle.db, w.ctx.ownerBeta, id, false),
    ).toBeNull();
  });
});

describe("Phase 61: AI drafts", () => {
  it("uses only processable references, before calling the model", async () => {
    await w.enable("education.ai");
    await setEducationAiBudget(w.handle.db, w.ctx.owner, 5);
    const { id } = await createReference(w.handle.db, w.ctx.teacherA, {
      kind: "textbook",
      title: "Maths Class 5",
      board: "CBSE",
      edition: "2024",
      pageFrom: 40,
      pageTo: 44,
      excerpt: "",
      note: "",
      url: "",
    });
    await publishReference(w.handle.db, w.ctx.teacherA, id);
    w.ids.book = id;
    const provider = new MockTextProvider();
    await expect(
      draftActivity(
        w.handle.db,
        w.ctx.teacherA,
        {
          conceptId: w.ids.concept!,
          type: "question_set",
          bandId: w.ids.primary!,
          language: "en",
          referenceIds: [id],
        },
        provider,
      ),
    ).rejects.toBeInstanceOf(ReferenceUseStateError);
    expect(provider.calls).toHaveLength(0);
  });

  it("is traceable to its inputs, holds no student data, and waits for review", async () => {
    const provider = new MockTextProvider();
    const feedback =
      "You may have changed only one number; multiply the top and bottom by the same number.";
    provider.answerNext(
      JSON.stringify({
        title: "Equal fractions",
        text: "Practise finding equal fractions.",
        questions: [
          {
            type: "multiple_choice",
            prompt: "Which equals 1/2?",
            options: ["2/4", "2/3"],
            answer: "2/4",
            hint: "",
            feedback,
            sources: [1, 2],
          },
          {
            type: "fill_blank",
            prompt: "4/8 = ___",
            answer: "1/2",
            feedback,
            sources: [2],
          },
          {
            type: "short_answer",
            prompt: "Who invented fractions?",
            answer: "Nobody knows",
            feedback,
            sources: [7],
          },
          {
            type: "worked_problem",
            prompt: "Simplify 12/16",
            answer: "3/4",
            feedback,
            sources: [1],
          },
          {
            type: "short_answer",
            prompt: "Is 2/4 bigger?",
            answer: "No",
            feedback: "Wrong",
            sources: [1],
          },
          {
            type: "short_answer",
            prompt: "Untraced",
            answer: "x",
            feedback,
            sources: [],
          },
        ],
      }),
    );
    const { id, dropped } = await draftActivity(
      w.handle.db,
      w.ctx.teacherA,
      {
        conceptId: w.ids.concept!,
        type: "question_set",
        bandId: w.ids.primary!,
        language: "en",
      },
      provider,
    );
    expect(dropped).toBe(4);
    const sent = provider.calls[0]!;
    expect(`${sent.system}\n${sent.prompt}`).not.toMatch(
      /Aarav|Kumarswamy|90000|Guardian|5A|Teacher A/,
    );
    expect(sent.prompt).toContain("1. [concept]");
    expect(sent.prompt).toContain("2. [objective]");
    const view = (await getActivity(w.handle.db, w.ctx.teacherA, id))!;
    expect(view).toMatchObject({
      status: "draft",
      source: "ai_draft",
      unreviewed: true,
    });
    expect(view.sources).toEqual([
      expect.objectContaining({ kind: "concept", id: w.ids.concept }),
      expect.objectContaining({ kind: "objective", id: w.ids.objective }),
    ]);
    expect(view.content.questions!.map((q) => q.sources)).toEqual([
      [1, 2],
      [2],
    ]);
    // Nothing reaches students without a teacher: the database refuses an unreviewed approval.
    await expect(
      w.sql(
        "update learning_activities set status = 'teacher_approved', reviewed_by_user_id = $2, reviewed_at = now() where id = $1",
        [id, w.ctx.teacherA.userId],
      ),
    ).rejects.toThrow(/learning_activities_review_consistent/);
    await approveActivity(w.handle.db, w.ctx.teacherA, id);
    expect(
      (await getActivity(w.handle.db, w.ctx.teacherA, id))!.unreviewed,
    ).toBe(false);
  });
});

describe("Phase 61: templates and institutes", () => {
  it("saves a template only when it is a valid activity", async () => {
    await expect(
      createTemplate(w.handle.db, w.ctx.teacherA, {
        type: "question_set",
        name: "Broken",
        body: "Q: no answer\nFeedback: Look again at the question and the units.",
      }),
    ).rejects.toBeInstanceOf(ActivityInputError);
    const { id } = await createTemplate(w.handle.db, w.ctx.teacherA, {
      type: "question_set",
      name: "Two-question check",
      body: questions,
    });
    expect(id).toBeTruthy();
  });

  it("another institute sees and changes nothing", async () => {
    expect(
      await getActivity(w.handle.db, w.ctx.ownerBeta, w.ids.explanation!),
    ).toBeNull();
    await expect(
      approveActivity(w.handle.db, w.ctx.ownerBeta, w.ids.explanation!),
    ).rejects.toBeInstanceOf(FeatureOffError);
    expect(
      await listActivitiesForGroups(w.handle.db, w.ids.beta!, students5A()),
    ).toEqual([]);
  });
});
