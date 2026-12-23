import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MockStorage } from "@/integrations/storage/mock";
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
import { recordWorkStatus } from "@/modules/continuity";
import { recordObservation } from "@/modules/education/insights";
import { confirmLessonRecord, recordLesson } from "@/modules/education/lessons";
import {
  confirmSnapshot,
  familyGrowth,
  getSnapshot,
  GrowthError,
  listRubrics,
  listStudentSnapshots,
  loadDefaultRubrics,
  readRubricFiles,
  saveSnapshot,
  startSnapshot,
  updateDimension,
} from "@/modules/growth-profile";
import {
  createLearningItem,
  publishLearningItem,
} from "@/modules/learning/items";
import { setFeatureFlag } from "@/modules/operations/feature-flags";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 70 (ADR-0075): the evidence-based growth profile. Unconfirmed content never reaches families; the early years
 * have no levels; no evidence is "not enough evidence yet"; never another student's data; every change audited.
 */
let w: EducationWorld;
const db = () => w.handle.db;
const kids: Record<string, { enrollmentId: string; studentId: string }> = {};
const ev: Record<string, string> = {};

async function enrol(name: string) {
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
  const [row] = await w.sql<{ student_id: string }>(
    "select student_id from student_enrollments where id = $1",
    [enrollmentId],
  );
  return { enrollmentId, studentId: row!.student_id };
}

const rubric = async (key: string) =>
  (await listRubrics(db(), w.ctx.teacherA)).find((r) => r.key === key)!;

beforeAll(async () => {
  w = await educationWorld("p70");
  const [a] = await w.sql<{ student_id: string }>(
    "select student_id from student_enrollments where id = $1",
    [w.ids.enrollmentA],
  );
  kids.aarav = { enrollmentId: w.ids.enrollmentA!, studentId: a!.student_id };
  kids.bhavna = await enrol("Bhavna Rao");
  await w.enable(
    "education.lessons",
    "education.concepts",
    "education.activities",
    "education.practice",
    "education.insights",
    "students.history",
  );
  const { id: lesson } = await recordLesson(db(), w.ctx.teacherA, {
    groupKey: `section:${w.ids.sec5A}`,
    subjectId: w.ids.maths!,
    taughtOn: shiftDay(w.today, -3),
    note: "Comparing fractions",
    language: "en",
    concepts: ["Comparing fractions"],
  });
  await confirmLessonRecord(db(), w.ctx.teacherA, lesson);
  const [concept] = await w.sql<{ id: string }>(
    "select id from concepts where tenant_id = $1 limit 1",
    [w.ids.alpha],
  );
  const observe = async (enrollmentId: string, note: string) =>
    (
      await recordObservation(db(), w.ctx.teacherA, {
        groupKey: `section:${w.ids.sec5A}`,
        enrollmentId,
        conceptId: concept!.id,
        observedOn: shiftDay(w.today, -2),
        note,
      })
    ).id;
  ev.aaravObs = await observe(
    kids.aarav.enrollmentId,
    "Explained why 3/4 is more than 2/3 with strips",
  );
  ev.bhavnaObs = await observe(kids.bhavna.enrollmentId, "Bhavna's own note");
  const storage = new MockStorage("phase70-test-secret");
  const { id: item } = await createLearningItem(db(), storage, w.ctx.teacherA, {
    kind: "homework",
    title: "Fractions worksheet",
    body: "Exercise 3.2",
    dueOn: w.today,
    groups: [{ sectionId: w.ids.sec5A! }],
  });
  await publishLearningItem(db(), w.ctx.teacherA, item);
  ev.aaravWork = (
    await recordWorkStatus(db(), w.ctx.teacherA, {
      itemId: item,
      enrollmentId: kids.aarav.enrollmentId,
      status: "demonstrated_difficulty",
      source: "teacher_entered_paper",
    })
  ).id;
}, 180_000);
afterAll(async () => {
  await w?.close();
});

describe("Phase 70: rubrics", () => {
  it("every default rubric file is valid; the early years have no levels", () => {
    const files = readRubricFiles();
    expect(files.map((f) => f.key)).toContain("early_years");
    for (const f of files) {
      for (const l of f.levels) expect(l).not.toMatch(/[0-9]/);
      if (f.stage === "early_years") expect(f.levels).toEqual([]);
    }
  });

  it("loads once per institute, never overwriting what teachers reworded", async () => {
    await setFeatureFlag(db(), w.ctx.owner, {
      key: "students.growth",
      enabled: true,
    });
    await expect(loadDefaultRubrics(db(), w.ctx.teacherA)).rejects.toThrow();
    const first = await loadDefaultRubrics(db(), w.ctx.principal);
    expect(first.rubrics).toBe(5);
    const r = await rubric("classes_3_5");
    const dim = r.dimensions.find((d) => d.key === "reasoning")!;
    await updateDimension(db(), w.ctx.principal, {
      dimensionId: dim.id,
      name: "Reasoning",
      meaning: "Says why, in their own words.",
      evidenceHint: "Teacher notes of explanations.",
    });
    expect(await loadDefaultRubrics(db(), w.ctx.principal)).toEqual({
      rubrics: 0,
      dimensions: 0,
    });
    expect(
      (await rubric("classes_3_5")).dimensions.find(
        (d) => d.key === "reasoning",
      )!.meaning,
    ).toBe("Says why, in their own words.");
  });

  it("the database refuses levels in the early years and numbers as levels", async () => {
    const early = await rubric("early_years");
    await expect(
      w.sql("update growth_rubrics set levels = '[\"secure\"]' where id = $1", [
        early.id,
      ]),
    ).rejects.toMatchObject({
      constraint: "growth_rubrics_early_years_no_levels",
    });
    const r = await rubric("classes_6_8");
    await expect(
      w.sql('update growth_rubrics set levels = \'["1", "2"]\' where id = $1', [
        r.id,
      ]),
    ).rejects.toMatchObject({ constraint: "growth_rubrics_levels_words" });
  });
});

describe("Phase 70: growth snapshots", () => {
  it("only the student's teachers or reviewers start one", async () => {
    const r = await rubric("classes_3_5");
    const input = {
      studentId: kids.aarav!.studentId,
      rubricId: r.id,
      periodStart: shiftDay(w.today, -30),
      periodEnd: shiftDay(w.today, -1),
    };
    await expect(
      startSnapshot(db(), w.ctx.teacherB, input),
    ).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(startSnapshot(db(), w.ctx.ownerBeta, input)).rejects.toThrow();
    w.ids.snap = (await startSnapshot(db(), w.ctx.teacherA, input)).id;
    await expect(
      startSnapshot(db(), w.ctx.teacherA, input),
    ).rejects.toMatchObject({
      code: "state",
    });
  });

  it("uses only the student's own evidence; no evidence means not enough evidence yet", async () => {
    const { view, choices } = (await getSnapshot(
      db(),
      w.ctx.teacherA,
      w.ids.snap!,
    ))!;
    // The homework status was recorded today, after this period: not offered.
    expect(choices.map((c) => c.id)).toEqual([ev.aaravObs]);
    const dim = (key: string) =>
      view.dimensions.find((d) => d.key === key)!.dimensionId;
    await expect(
      saveSnapshot(db(), w.ctx.teacherA, {
        snapshotId: w.ids.snap!,
        summary: "",
        entries: [
          {
            dimensionId: dim("reasoning"),
            note: "Explained it",
            evidence: [{ kind: "observation", id: ev.bhavnaObs! }],
          },
        ],
      }),
    ).rejects.toBeInstanceOf(GrowthError);
    await expect(
      saveSnapshot(db(), w.ctx.teacherA, {
        snapshotId: w.ids.snap!,
        summary: "",
        entries: [
          {
            dimensionId: dim("curiosity"),
            note: "Very curious!",
            evidence: [],
          },
        ],
      }),
    ).rejects.toBeInstanceOf(GrowthError);
    await saveSnapshot(db(), w.ctx.teacherA, {
      snapshotId: w.ids.snap!,
      summary: "Comparing fractions became clearer this month.",
      entries: [
        {
          dimensionId: dim("reasoning"),
          note: "Explained why 3/4 is more than 2/3 using paper strips, without help.",
          level: "developing",
          evidence: [{ kind: "observation", id: ev.aaravObs! }],
        },
      ],
    });
    const after = (await getSnapshot(db(), w.ctx.teacherA, w.ids.snap!))!.view;
    expect(after.dimensions.find((d) => d.key === "reasoning")).toMatchObject({
      enoughEvidence: true,
      level: "developing",
    });
    expect(after.dimensions.find((d) => d.key === "curiosity")).toMatchObject({
      enoughEvidence: false,
      note: "",
    });
    // The database also refuses another student's evidence, however it is written.
    await expect(
      w.sql(
        `insert into growth_snapshot_entries (tenant_id, snapshot_id, version, dimension_id, note, evidence)
         values ($1, $2, 2, $3, 'x', $4)`,
        [
          w.ids.alpha,
          w.ids.snap,
          dim("reasoning"),
          JSON.stringify([{ kind: "observation", id: ev.bhavnaObs }]),
        ],
      ),
    ).rejects.toMatchObject({
      constraint: "growth_snapshot_entries_own_evidence",
    });
  });

  it("families never see a draft; once confirmed they see it without staff wording", async () => {
    expect(
      await familyGrowth(db(), w.ids.alpha!, kids.aarav!.studentId),
    ).toEqual([]);
    await confirmSnapshot(db(), w.ctx.teacherA, w.ids.snap!);
    const [shown] = (await familyGrowth(
      db(),
      w.ids.alpha!,
      kids.aarav!.studentId,
    ))!;
    expect(shown!.status).toBe("teacher_confirmed");
    expect(shown!.versions).toEqual([]);
    const reasoning = shown!.dimensions.find((d) => d.key === "reasoning")!;
    expect(reasoning.evidence).toEqual([
      {
        kind: "observation",
        id: ev.aaravObs,
        on: shiftDay(w.today, -2),
        label: null,
      },
    ]);
    expect(JSON.stringify(shown)).not.toContain('with strips"');
    expect(
      await familyGrowth(db(), w.ids.alpha!, kids.bhavna!.studentId),
    ).toEqual([]);
    expect(
      await familyGrowth(db(), w.ids.beta!, kids.aarav!.studentId),
    ).toBeNull();
  });

  it("a correction needs a reason, keeps the earlier version and is the one shown", async () => {
    const { view } = (await getSnapshot(db(), w.ctx.teacherA, w.ids.snap!))!;
    const reasoning = view.dimensions.find(
      (d) => d.key === "reasoning",
    )!.dimensionId;
    const entries = [
      {
        dimensionId: reasoning,
        note: "Explained why 3/4 is more than 2/3 using strips, after one hint.",
        level: "developing",
        evidence: [{ kind: "observation" as const, id: ev.aaravObs! }],
      },
    ];
    await expect(
      saveSnapshot(db(), w.ctx.teacherA, {
        snapshotId: w.ids.snap!,
        summary: "x",
        entries,
      }),
    ).rejects.toBeInstanceOf(GrowthError);
    await saveSnapshot(db(), w.ctx.teacherA, {
      snapshotId: w.ids.snap!,
      summary: "Comparing fractions became clearer this month.",
      entries,
      reason: "There was a hint",
    });
    const [shown] = (await familyGrowth(
      db(),
      w.ids.alpha!,
      kids.aarav!.studentId,
    ))!;
    expect(shown!.version).toBe(2);
    expect(
      shown!.dimensions.find((d) => d.key === "reasoning")!.note,
    ).toContain("after one hint");
    expect(
      shown!.dimensions.find((d) => d.key === "persistence")!.enoughEvidence,
    ).toBe(false);
    const staff = (await getSnapshot(db(), w.ctx.teacherA, w.ids.snap!))!.view;
    expect(staff.versions.map((v) => [v.version, v.reason])).toEqual([
      [2, "There was a hint"],
      [1, null],
    ]);
    await expect(
      w.sql(
        "update growth_snapshots set status = 'draft', confirmed_at = null, confirmed_by_user_id = null where id = $1",
        [w.ids.snap],
      ),
    ).rejects.toMatchObject({ constraint: "growth_snapshots_confirmed_stays" });
    await expect(
      w.sql("delete from growth_snapshot_entries where snapshot_id = $1", [
        w.ids.snap,
      ]),
    ).rejects.toMatchObject({ constraint: "growth_content_append_only" });
  });

  it("compares only with the student's own earlier confirmed snapshot", async () => {
    const r = await rubric("classes_3_5");
    const { id } = await startSnapshot(db(), w.ctx.teacherA, {
      studentId: kids.aarav!.studentId,
      rubricId: r.id,
      periodStart: w.today,
      periodEnd: w.today,
    });
    const { view, choices } = (await getSnapshot(db(), w.ctx.teacherA, id))!;
    expect(choices.map((c) => c.id)).toEqual([ev.aaravWork]);
    const dim = (key: string) => view.dimensions.find((d) => d.key === key)!;
    expect(dim("reasoning").earlier).toEqual({
      periodEnd: shiftDay(w.today, -1),
      note: "Explained why 3/4 is more than 2/3 using strips, after one hint.",
      level: "developing",
    });
    expect(dim("persistence").earlier).toBeNull();
    await saveSnapshot(db(), w.ctx.teacherA, {
      snapshotId: id,
      summary: "",
      entries: [
        {
          dimensionId: dim("persistence").dimensionId,
          note: "Found the worksheet difficult and asked for another try.",
          evidence: [{ kind: "activity", id: ev.aaravWork! }],
        },
      ],
    });
    const bhavnaStart = await startSnapshot(db(), w.ctx.teacherA, {
      studentId: kids.bhavna!.studentId,
      rubricId: r.id,
      periodStart: w.today,
      periodEnd: w.today,
    });
    const bhavna = (await getSnapshot(db(), w.ctx.teacherA, bhavnaStart.id))!
      .view;
    expect(bhavna.dimensions.every((d) => d.earlier === null)).toBe(true);
    const list = (await listStudentSnapshots(
      db(),
      w.ctx.teacherA,
      kids.aarav!.studentId,
    ))!;
    expect(list.snapshots.map((x) => x.status)).toEqual([
      "draft",
      "teacher_confirmed",
    ]);
    // The draft is not shown to the family; the confirmed one still is.
    expect(
      (await familyGrowth(db(), w.ids.alpha!, kids.aarav!.studentId))!,
    ).toHaveLength(1);
  });

  it("every change is audited", async () => {
    const actions = (
      await w.sql<{ action: string }>(
        "select action from audit_logs where resource_id = $1 order by created_at",
        [w.ids.snap],
      )
    ).map((r) => r.action);
    expect(actions).toEqual([
      "growth.snapshot_started",
      "growth.snapshot_saved",
      "growth.snapshot_confirmed",
      "growth.snapshot_corrected",
    ]);
  });
});
