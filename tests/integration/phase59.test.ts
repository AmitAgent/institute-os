import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MockTextProvider } from "@/integrations/ai-providers/mock";
import { shiftDay } from "@/modules/attendance";
import {
  EducationAiBudgetError,
  setEducationAiBudget,
} from "@/modules/education/ai";
import {
  addLessonConcepts,
  confirmLessonRecord,
  correctLessonRecord,
  getLessonCoverage,
  getLessonRecord,
  LessonNotFoundError,
  LessonStateError,
  lessonsNotRecorded,
  listCoverageChoices,
  listLessonHistory,
  listMyLessonChoices,
  listTodayLessons,
  recordLesson,
  reviewLessonConcept,
  reviewLessonRecord,
  structureLessonNote,
} from "@/modules/education/lessons";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import {
  createSchoolClass,
  createSchoolSection,
} from "@/modules/academics-school";
import {
  assignStaffToBranchProgram,
  assignSubstitute,
  assignTeacher,
  createLeaveType,
  createStaff,
  decideLeave,
  leaveCover,
  linkStaffAccount,
  requestLeave,
} from "@/modules/staff";
import { getGroupProgress } from "@/modules/timetable";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 59 (ADR-0064): the teacher's daily lesson record. Own groups only, substitutes on their covered dates,
 * AI concepts never confirmed without review, the model never sees a student's name, corrections keep history,
 * syllabus progress changes only on the explicit tick, institutes never mix.
 */
let w: EducationWorld;
const key5A = () => `section:${w.ids.sec5A}`;
const key5B = () => `section:${w.ids.sec5B}`;

beforeAll(async () => {
  w = await educationWorld("p59");
}, 240_000);
afterAll(async () => {
  await w?.close();
});

describe("Phase 59: switched off by default", () => {
  it("refuses to record while education.lessons is off, and the tile is hidden", async () => {
    await expect(
      recordLesson(w.handle.db, w.ctx.teacherA, {
        groupKey: key5A(),
        subjectId: w.ids.maths!,
        note: "Fractions intro",
        language: "en",
      }),
    ).rejects.toBeInstanceOf(FeatureOffError);
    expect(
      await lessonsNotRecorded(w.handle.db, w.ctx.principal, w.today),
    ).toBeNull();
    await w.enable("education.lessons");
  });
});

describe("Phase 105: choosing a class without a timetable", () => {
  const labels = (
    choices: Awaited<ReturnType<typeof listCoverageChoices>>,
  ): string[] => choices.map((c) => `${c.groupLabel} ${c.subjectName}`);
  let class10: string;

  it("a reader may open every class of their branches; classes come in school order", async () => {
    class10 = (
      await createSchoolClass(w.handle.db, w.ctx.owner, {
        branchProgramId: w.ids.pNorth!,
        name: "Class 10",
      })
    ).id;
    await createSchoolSection(w.handle.db, w.ctx.owner, {
      classId: class10,
      academicYearId: w.ids.year!,
      name: "A",
    });
    const all = [
      "Class 5 A Mathematics",
      "Class 5 A Science",
      "Class 5 B Mathematics",
      "Class 5 B Science",
      "Class 10 A Mathematics",
      "Class 10 A Science",
    ];
    for (const who of [w.ctx.owner, w.ctx.principal, w.ctx.coordinator])
      expect(labels(await listCoverageChoices(w.handle.db, who))).toEqual(all);
    expect(
      await listCoverageChoices(w.handle.db, w.ctx.coordinatorSouth),
    ).toEqual([]);
    expect(await listCoverageChoices(w.handle.db, w.ctx.accountant)).toEqual(
      [],
    );
    expect(
      labels(await listCoverageChoices(w.handle.db, w.ctx.teacherA)),
    ).toEqual(["Class 5 A Mathematics"]);
  });

  it("offers only the subjects a class studies, once they are chosen", async () => {
    await w.sql(
      `insert into class_subjects (tenant_id, class_id, subject_id, branch_program_id, branch_id)
       values ($1, $2, $3, $4, $5)`,
      [w.ids.alpha, class10, w.ids.science, w.ids.pNorth, w.ids.north],
    );
    expect(
      labels(await listCoverageChoices(w.handle.db, w.ctx.owner)).slice(4),
    ).toEqual(["Class 10 A Science"]);
  });

  it("recording still offers only what the person teaches, with or without a period", async () => {
    expect(await listMyLessonChoices(w.handle.db, w.ctx.owner)).toEqual([]);
    expect(
      labels(await listMyLessonChoices(w.handle.db, w.ctx.teacherA)),
    ).toEqual(["Class 5 A Mathematics"]);
    // An owner who teaches a class that has no timetable yet: it was missing from the form before.
    const { id: staffId } = await createStaff(w.handle.db, w.ctx.owner, {
      fullName: "Owner Who Teaches",
      homeBranchId: w.ids.north!,
      employmentStatus: "active",
    });
    await linkStaffAccount(
      w.handle.db,
      w.ctx.owner,
      staffId,
      w.ctx.owner.membershipId,
    );
    await assignStaffToBranchProgram(w.handle.db, w.ctx.owner, {
      staffId,
      branchProgramId: w.ids.pNorth!,
      startsOn: shiftDay(w.today, -30),
    });
    await assignTeacher(w.handle.db, w.ctx.owner, {
      staffId,
      kind: "subject_teacher",
      sectionId: w.ids.sec5B!,
      subjectId: w.ids.science!,
      startsOn: shiftDay(w.today, -30),
    });
    expect(labels(await listMyLessonChoices(w.handle.db, w.ctx.owner))).toEqual(
      ["Class 5 B Science"],
    );
  });
});

describe("Phase 59: recording", () => {
  it("lists today's periods for the teacher, pre-filled", async () => {
    const today = await listTodayLessons(w.handle.db, w.ctx.teacherA);
    expect(today).toHaveLength(1);
    expect(today[0]).toMatchObject({
      slotId: w.ids.slot5A,
      groupKey: key5A(),
      subjectId: w.ids.maths,
      covering: false,
      recordId: null,
    });
    expect(await listTodayLessons(w.handle.db, w.ctx.accountant)).toEqual([]);
  });

  it("a teacher records only for their own class and subject", async () => {
    await expect(
      recordLesson(w.handle.db, w.ctx.teacherA, {
        groupKey: key5B(),
        subjectId: w.ids.maths!,
        note: "Not my class",
        language: "en",
      }),
    ).rejects.toBeInstanceOf(LessonNotFoundError);
    await expect(
      recordLesson(w.handle.db, w.ctx.teacherA, {
        groupKey: key5A(),
        subjectId: w.ids.science!,
        note: "Not my subject",
        language: "en",
      }),
    ).rejects.toBeInstanceOf(LessonNotFoundError);
    await expect(
      recordLesson(w.handle.db, w.ctx.accountant, {
        groupKey: key5A(),
        subjectId: w.ids.maths!,
        note: "x",
        language: "en",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    // Not in the future, not more than 7 days late.
    await expect(
      recordLesson(w.handle.db, w.ctx.teacherA, {
        groupKey: key5A(),
        subjectId: w.ids.maths!,
        taughtOn: shiftDay(w.today, 1),
        note: "Tomorrow",
        language: "en",
      }),
    ).rejects.toThrow(/on or after/);
  });

  it("saves the note exactly as typed, with the teacher's concepts accepted", async () => {
    const note =
      "Fractions: aaj equivalent fractions paper folding se, Aarav ne 3/6 = 1/2 dikhaya. Call 98765 43210 for doubts.";
    const { id } = await recordLesson(w.handle.db, w.ctx.teacherA, {
      groupKey: key5A(),
      subjectId: w.ids.maths!,
      slotId: w.ids.slot5A,
      unitId: w.ids.fractions,
      note,
      language: "hinglish",
      concepts: ["Equivalent fractions"],
    });
    w.ids.record = id;
    const view = await getLessonRecord(w.handle.db, w.ctx.teacherA, id);
    expect(view).toMatchObject({
      note,
      status: "draft",
      version: 1,
      unitId: w.ids.fractions,
    });
    expect(view!.concepts).toEqual([
      expect.objectContaining({
        title: "Equivalent fractions",
        source: "teacher",
        reviewStatus: "accepted",
      }),
    ]);
    // The same period cannot be recorded twice for the day.
    await expect(
      recordLesson(w.handle.db, w.ctx.teacherA, {
        groupKey: key5A(),
        subjectId: w.ids.maths!,
        slotId: w.ids.slot5A,
        note: "again",
        language: "en",
      }),
    ).rejects.toBeInstanceOf(LessonStateError);
  });
});

describe("Phase 59: AI structure my note", () => {
  it("needs education.ai and a budget; without them the teacher carries on by hand", async () => {
    const provider = new MockTextProvider();
    await expect(
      structureLessonNote(w.handle.db, w.ctx.teacherA, w.ids.record!, provider),
    ).rejects.toBeInstanceOf(FeatureOffError);
    await w.enable("education.ai");
    await expect(
      structureLessonNote(w.handle.db, w.ctx.teacherA, w.ids.record!, provider),
    ).rejects.toBeInstanceOf(EducationAiBudgetError);
    expect(provider.calls).toHaveLength(0);
    await setEducationAiBudget(w.handle.db, w.ctx.owner, 5);
  });

  it("sends no student name or number, and saves suggestions as pending AI drafts only", async () => {
    const provider = new MockTextProvider();
    provider.answerNext(
      JSON.stringify({
        concepts: [
          { title: "Equivalent fractions", description: "duplicate" },
          { title: "Simplest form", description: "Dividing by the HCF" },
          { title: "<script>", description: "" },
        ],
      }),
    );
    const result = await structureLessonNote(
      w.handle.db,
      w.ctx.teacherA,
      w.ids.record!,
      provider,
    );
    expect(result.added).toBe(1);
    const sent = provider.calls[0]!;
    expect(`${sent.system}\n${sent.prompt}`).not.toMatch(
      /Aarav|Kumarswamy|98765|43210/,
    );
    expect(sent.prompt).toContain("[student]");
    expect(sent.prompt).toContain("Mathematics");
    const view = (await getLessonRecord(
      w.handle.db,
      w.ctx.teacherA,
      w.ids.record!,
    ))!;
    const ai = view.concepts.filter((c) => c.source === "ai_draft");
    expect(ai).toEqual([
      expect.objectContaining({
        title: "Simplest form",
        reviewStatus: "pending",
        conceptId: null,
      }),
    ]);
    w.ids.aiConcept = ai[0]!.id;
    const usage = await w.sql<{ purpose: string; status: string }>(
      "select purpose, status from education_ai_usage where tenant_id = $1",
      [w.ids.alpha],
    );
    expect(usage).toEqual([{ purpose: "structure_note", status: "succeeded" }]);
  });

  it("cannot confirm while a suggestion waits; the database refuses too", async () => {
    await expect(
      confirmLessonRecord(w.handle.db, w.ctx.teacherA, w.ids.record!),
    ).rejects.toBeInstanceOf(LessonStateError);
    await expect(
      w.sql(
        "update lesson_records set status = 'confirmed', confirmed_by_user_id = $2, confirmed_at = now() where id = $1",
        [w.ids.record, w.ctx.teacherA.userId],
      ),
    ).rejects.toThrow(/lesson_records_concepts_unreviewed|review every/);
    // Nobody else reviews the teacher's suggestions.
    await expect(
      reviewLessonConcept(w.handle.db, w.ctx.teacherB, w.ids.aiConcept!, {
        decision: "accept",
      }),
    ).rejects.toBeInstanceOf(LessonNotFoundError);
    await reviewLessonConcept(w.handle.db, w.ctx.teacherA, w.ids.aiConcept!, {
      decision: "accept",
      title: "Simplest form of a fraction",
    });
  });

  it("confirming without the tick leaves lesson_progress alone; concepts join the concept list", async () => {
    const result = await confirmLessonRecord(
      w.handle.db,
      w.ctx.teacherA,
      w.ids.record!,
    );
    expect(result).toEqual({ progressUpdated: false, progressRefused: false });
    const progress = await w.sql(
      "select * from lesson_progress where tenant_id = $1",
      [w.ids.alpha],
    );
    expect(progress).toEqual([]);
    const concepts = await w.sql<{ title: string }>(
      "select title from concepts where tenant_id = $1 order by title",
      [w.ids.alpha],
    );
    expect(concepts.map((c) => c.title)).toEqual([
      "Equivalent fractions",
      "Simplest form of a fraction",
    ]);
    await expect(
      addLessonConcepts(w.handle.db, w.ctx.teacherA, w.ids.record!, ["More"]),
    ).rejects.toBeInstanceOf(LessonStateError);
  });

  it("the explicit tick moves the unit through the existing syllabus service", async () => {
    const { id } = await recordLesson(w.handle.db, w.ctx.teacherA, {
      groupKey: key5A(),
      subjectId: w.ids.maths!,
      taughtOn: shiftDay(w.today, -1),
      unitId: w.ids.fractions,
      note: "Fractions practice",
      language: "en",
    });
    await confirmLessonRecord(w.handle.db, w.ctx.teacherA, id, {
      progress: "in_progress",
    });
    const progress = await getGroupProgress(w.handle.db, w.ctx.teacherA, {
      sectionId: w.ids.sec5A!,
    });
    const unit = progress!.subjects[0]!.units.find(
      (u) => u.id === w.ids.fractions,
    );
    expect(unit?.status).toBe("in_progress");
    const [log] = await w.sql<{ actor_user_id: string }>(
      "select actor_user_id from audit_logs where tenant_id = $1 and action = 'lesson_progress.recorded'",
      [w.ids.alpha],
    );
    expect(log!.actor_user_id).toBe(w.ctx.teacherA.userId);
  });
});

describe("Phase 59: corrections keep history", () => {
  it("saves the earlier version with its reason; the database refuses a silent edit", async () => {
    await expect(
      w.sql(
        "update lesson_records set original_note = 'changed' where id = $1",
        [w.ids.record],
      ),
    ).rejects.toThrow(/lesson_records_history_kept|correction/);
    const { version } = await correctLessonRecord(
      w.handle.db,
      w.ctx.teacherA,
      w.ids.record!,
      {
        note: "Fractions: equivalent fractions and simplest form (corrected)",
        language: "en",
        unitId: w.ids.fractions,
        concepts: ["Equivalent fractions", "Simplest form of a fraction"],
        reason: "Typed the wrong example",
      },
    );
    expect(version).toBe(2);
    const view = (await getLessonRecord(
      w.handle.db,
      w.ctx.teacherA,
      w.ids.record!,
    ))!;
    expect(view.status).toBe("corrected");
    expect(view.history).toHaveLength(1);
    expect(view.history[0]).toMatchObject({
      version: 1,
      reason: "Typed the wrong example",
    });
    expect(view.history[0]!.note).toContain("paper folding");
    await expect(
      w.sql("delete from lesson_records where id = $1", [w.ids.record]),
    ).rejects.toThrow(/kept/);
    await expect(
      w.sql("update lesson_record_versions set reason = 'x'"),
    ).rejects.toThrow(/never changes/);
    // Another teacher cannot correct it.
    await expect(
      correctLessonRecord(w.handle.db, w.ctx.teacherB, w.ids.record!, {
        note: "x",
        language: "en",
        reason: "mine now",
      }),
    ).rejects.toBeInstanceOf(LessonNotFoundError);
  });
});

describe("Phase 59: substitutes", () => {
  it("a substitute records only for the covered group and dates", async () => {
    const { id: typeId } = await createLeaveType(w.handle.db, w.ctx.owner, {
      name: "Duty",
      yearlyAllowanceDays: "",
    });
    const { id: leaveId } = await requestLeave(w.handle.db, w.ctx.teacherB, {
      typeId,
      startsOn: w.today,
      endsOn: w.today,
      reason: "Workshop",
    });
    await decideLeave(w.handle.db, w.ctx.principal, {
      leaveId,
      decision: "approve",
    });
    // Before the cover: refused.
    await expect(
      recordLesson(w.handle.db, w.ctx.teacherC, {
        groupKey: key5B(),
        subjectId: w.ids.maths!,
        note: "Cover lesson",
        language: "en",
      }),
    ).rejects.toBeInstanceOf(LessonNotFoundError);
    const cover = (await leaveCover(w.handle.db, w.ctx.principal, leaveId))!;
    const group = cover.groups.find((g) => g.subjectId === w.ids.maths)!;
    await assignSubstitute(w.handle.db, w.ctx.principal, {
      leaveId,
      groupKey: group.key,
      substituteStaffId: w.ids.staffC!,
      startsOn: w.today,
      endsOn: w.today,
    });
    const todays = await listTodayLessons(w.handle.db, w.ctx.teacherC);
    expect(todays).toEqual([
      expect.objectContaining({ slotId: w.ids.slot5B, covering: true }),
    ]);
    const { id } = await recordLesson(w.handle.db, w.ctx.teacherC, {
      groupKey: key5B(),
      subjectId: w.ids.maths!,
      slotId: w.ids.slot5B,
      note: "Cover: revised fractions",
      language: "en",
    });
    expect(id).toBeTruthy();
    // Yesterday is not a covered date.
    await expect(
      recordLesson(w.handle.db, w.ctx.teacherC, {
        groupKey: key5B(),
        subjectId: w.ids.maths!,
        taughtOn: shiftDay(w.today, -1),
        note: "Not covered",
        language: "en",
      }),
    ).rejects.toBeInstanceOf(LessonNotFoundError);
    await confirmLessonRecord(w.handle.db, w.ctx.teacherC, id);
  });
});

describe("Phase 59: reading, review, Command Centre", () => {
  it("coverage shows taught, planned and untouched units", async () => {
    const coverage = (await getLessonCoverage(
      w.handle.db,
      w.ctx.coordinator,
      key5A(),
      w.ids.maths!,
    ))!;
    expect(coverage.units.map((u) => [u.title, u.state])).toEqual([
      ["Fractions", "taught"],
      ["Decimals", "untouched"],
    ]);
    expect(coverage.concepts.map((c) => c.title).sort()).toEqual([
      "Equivalent fractions",
      "Simplest form of a fraction",
    ]);
    // A coordinator of another branch, an accountant and another institute see nothing.
    expect(
      await getLessonCoverage(
        w.handle.db,
        w.ctx.coordinatorSouth,
        key5A(),
        w.ids.maths!,
      ),
    ).toBeNull();
    expect(
      await getLessonCoverage(
        w.handle.db,
        w.ctx.accountant,
        key5A(),
        w.ids.maths!,
      ),
    ).toBeNull();
    expect(
      await getLessonCoverage(
        w.handle.db,
        w.ctx.ownerBeta,
        key5A(),
        w.ids.maths!,
      ),
    ).toBeNull();
  });

  it("history searches notes and concepts within the reader's scope", async () => {
    const found = await listLessonHistory(w.handle.db, w.ctx.principal, {
      q: "simplest",
    });
    expect(found.map((f) => f.id)).toContain(w.ids.record);
    expect(
      await listLessonHistory(w.handle.db, w.ctx.coordinatorSouth),
    ).toEqual([]);
    expect(await listLessonHistory(w.handle.db, w.ctx.ownerBeta)).toEqual([]);
    expect(
      await getLessonRecord(w.handle.db, w.ctx.ownerBeta, w.ids.record!),
    ).toBeNull();
  });

  it("a coordinator marks a lesson seen without changing it", async () => {
    await expect(
      reviewLessonRecord(w.handle.db, w.ctx.teacherA, w.ids.record!, "ok"),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await reviewLessonRecord(
      w.handle.db,
      w.ctx.coordinator,
      w.ids.record!,
      "Good use of paper folding",
    );
    const view = (await getLessonRecord(
      w.handle.db,
      w.ctx.teacherA,
      w.ids.record!,
    ))!;
    expect(view.reviewNote).toBe("Good use of paper folding");
    expect(view.version).toBe(2);
  });

  it("the Command Centre counts periods not recorded today, per teacher", async () => {
    const rows = await lessonsNotRecorded(
      w.handle.db,
      w.ctx.principal,
      w.today,
    );
    // 5A's period has a confirmed record (A); 5B's was recorded by the substitute.
    expect(rows).toEqual([]);
    expect(
      await lessonsNotRecorded(w.handle.db, w.ctx.teacherA, w.today),
    ).toBeNull();
  });
});
