import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { MockTextProvider } from "@/integrations/ai-providers/mock";
import { setEducationAiBudget } from "@/modules/education/ai";
import {
  addObjective,
  addPrerequisite,
  archiveReference,
  attachReference,
  authoriseReference,
  createReference,
  CurriculumNotFoundError,
  CurriculumStateError,
  getConcept,
  getReference,
  listConcepts,
  listReferences,
  publishReference,
  referenceForProcessing,
  ReferenceUseStateError,
  retireObjective,
  reviewObjective,
  reviewPrerequisite,
  suggestConceptDetails,
  updateReferenceDraft,
} from "@/modules/education/curriculum";
import {
  confirmLessonRecord,
  getLessonCoverage,
  getLessonRecord,
  recordLesson,
} from "@/modules/education/lessons";
import { AccessDeniedError } from "@/modules/identity-access/policy";
import { FeatureOffError } from "@/modules/operations/feature-flags";
import { educationWorld, type EducationWorld } from "./education-setup";

vi.mock("server-only", () => ({}));

/**
 * Phase 60 (ADR-0065): objectives and prerequisites reviewed by a teacher; a prerequisite loop refused by the service
 * and the database; references scoped to the institute, frozen once published, never holding a textbook's text; AI
 * processing only with recorded authorised use and the owner's switch.
 */
let w: EducationWorld;
const c = {} as Record<string, string>;

beforeAll(async () => {
  w = await educationWorld("p60");
  await w.enable("education.lessons");
  const { id } = await recordLesson(w.handle.db, w.ctx.teacherA, {
    groupKey: `section:${w.ids.sec5A}`,
    subjectId: w.ids.maths!,
    slotId: w.ids.slot5A,
    unitId: w.ids.fractions,
    note: "Fractions with paper strips",
    language: "en",
    concepts: [
      "Fraction as part of a whole",
      "Equivalent fractions",
      "Simplest form",
    ],
  });
  w.ids.record = id;
  await confirmLessonRecord(w.handle.db, w.ctx.teacherA, id);
  for (const row of await w.sql<{ id: string; title: string }>(
    "select id, title from concepts where tenant_id = $1",
    [w.ids.alpha],
  ))
    c[row.title] = row.id;
}, 240_000);
afterAll(async () => {
  await w?.close();
});

const part = () => c["Fraction as part of a whole"]!;
const equiv = () => c["Equivalent fractions"]!;
const simplest = () => c["Simplest form"]!;

describe("Phase 60: objectives", () => {
  it("needs education.concepts", async () => {
    await expect(
      addObjective(w.handle.db, w.ctx.teacherA, equiv(), {
        statement: "Show two fractions are equal using strips",
        evidenceType: "diagram",
      }),
    ).rejects.toBeInstanceOf(FeatureOffError);
    await w.enable("education.concepts");
  });

  it("a teacher of the subject writes objectives; others in scope only", async () => {
    await addObjective(w.handle.db, w.ctx.teacherA, equiv(), {
      statement: "Show two fractions are equal using paper strips",
      evidenceType: "diagram",
    });
    // Teacher B teaches maths in 5B: same subject, allowed.
    await addObjective(w.handle.db, w.ctx.teacherB, equiv(), {
      statement: "Write three fractions equal to 1/2",
      evidenceType: "written",
    });
    // Teacher C teaches no maths; the South coordinator is in another branch; the accountant has no permission.
    await expect(
      addObjective(w.handle.db, w.ctx.teacherC, equiv(), {
        statement: "Not mine",
        evidenceType: "oral",
      }),
    ).rejects.toBeInstanceOf(CurriculumNotFoundError);
    await expect(
      addObjective(w.handle.db, w.ctx.coordinatorSouth, equiv(), {
        statement: "Other branch",
        evidenceType: "oral",
      }),
    ).rejects.toBeInstanceOf(CurriculumNotFoundError);
    await expect(
      addObjective(w.handle.db, w.ctx.accountant, equiv(), {
        statement: "No permission",
        evidenceType: "oral",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    // The North coordinator manages the syllabus there.
    await addObjective(w.handle.db, w.ctx.coordinator, simplest(), {
      statement: "Reduce a fraction to its simplest form",
      evidenceType: "worked_solution",
    });
    const view = (await getConcept(w.handle.db, w.ctx.teacherC, equiv()))!;
    expect(view.canEdit).toBe(false);
    expect(view.objectives.map((o) => o.status)).toEqual([
      "reviewed",
      "reviewed",
    ]);
  });

  it("AI suggestions wait for a teacher; the request carries no student data", async () => {
    await w.enable("education.ai");
    await setEducationAiBudget(w.handle.db, w.ctx.owner, 5);
    const provider = new MockTextProvider();
    provider.answerNext(
      JSON.stringify({
        objectives: [
          {
            statement: "Explain why 2/4 and 1/2 name the same amount",
            evidence: "oral",
          },
          {
            statement: "Write three fractions equal to 1/2",
            evidence: "written",
          },
          { statement: "<b>bad</b>", evidence: "oral" },
          { statement: "Unknown evidence", evidence: "dance" },
        ],
        prerequisites: [
          { n: 1, relation: "requires" },
          { n: 99, relation: "requires" },
        ],
      }),
    );
    const result = await suggestConceptDetails(
      w.handle.db,
      w.ctx.teacherA,
      equiv(),
      provider,
    );
    expect(result).toEqual({ objectives: 1, prerequisites: 1, dropped: 4 });
    const sent = provider.calls[0]!;
    expect(`${sent.system}\n${sent.prompt}`).not.toMatch(
      /Aarav|Kumarswamy|90000|Guardian/,
    );
    expect(sent.prompt).toContain("Equivalent fractions");
    const view = (await getConcept(w.handle.db, w.ctx.teacherA, equiv()))!;
    const draft = view.objectives.find((o) => o.status === "draft")!;
    expect(draft).toMatchObject({ source: "ai_draft" });
    const link = view.prerequisites.find((p) => p.status === "draft")!;
    expect(link.conceptId).toBe(part());
    // Coverage counts reviewed objectives only.
    expect(
      (
        await listConcepts(w.handle.db, w.ctx.teacherA, {
          withoutObjective: true,
        })
      ).map((r) => r.title),
    ).toEqual(["Fraction as part of a whole"]);
    // The database refuses an AI suggestion saved as reviewed.
    await expect(
      w.sql(
        `insert into learning_objectives (tenant_id, concept_id, statement, evidence_type, status, source,
           created_by_user_id, reviewed_by_user_id, reviewed_at)
         values ($1, $2, 'Sneaky', 'oral', 'reviewed', 'ai_draft', $3, $3, now())`,
        [w.ids.alpha, equiv(), w.ctx.teacherA.userId],
      ),
    ).rejects.toThrow(/review/);
    await reviewObjective(w.handle.db, w.ctx.teacherA, draft.id, {
      decision: "accept",
      statement: "Explain why 2/4 and 1/2 are the same amount",
    });
    await reviewPrerequisite(w.handle.db, w.ctx.teacherA, link.id, "accept");
    const after = (await getConcept(w.handle.db, w.ctx.teacherA, equiv()))!;
    expect(
      after.objectives.filter((o) => o.status === "reviewed"),
    ).toHaveLength(3);
    // A reviewed objective is frozen; it can only be retired.
    await expect(
      w.sql(
        "update learning_objectives set statement = 'changed' where id = $1",
        [draft.id],
      ),
    ).rejects.toThrow(/cannot change/);
    await expect(
      w.sql("delete from learning_objectives where id = $1", [draft.id]),
    ).rejects.toThrow(/never deleted/);
    await retireObjective(w.handle.db, w.ctx.teacherA, draft.id);
  });
});

describe("Phase 60: prerequisites", () => {
  it("refuses a loop in the service and in the database", async () => {
    // equiv requires part (accepted above); simplest requires equiv.
    await addPrerequisite(w.handle.db, w.ctx.teacherA, simplest(), {
      prerequisiteId: equiv(),
      relation: "requires",
    });
    await expect(
      addPrerequisite(w.handle.db, w.ctx.teacherA, part(), {
        prerequisiteId: simplest(),
        relation: "helps",
      }),
    ).rejects.toBeInstanceOf(CurriculumStateError);
    await expect(
      addPrerequisite(w.handle.db, w.ctx.teacherA, equiv(), {
        prerequisiteId: equiv(),
        relation: "helps",
      }),
    ).rejects.toThrow(/itself/);
    await expect(
      w.sql(
        `insert into concept_prerequisites (tenant_id, concept_id, prerequisite_concept_id, relation, status, source,
           created_by_user_id, reviewed_by_user_id, reviewed_at)
         values ($1, $2, $3, 'requires', 'reviewed', 'teacher', $4, $4, now())`,
        [w.ids.alpha, part(), simplest(), w.ctx.teacherA.userId],
      ),
    ).rejects.toThrow(/loop/);
    // The same link twice is refused too.
    await expect(
      addPrerequisite(w.handle.db, w.ctx.teacherA, simplest(), {
        prerequisiteId: equiv(),
        relation: "helps",
      }),
    ).rejects.toThrow(/already/);
    const view = (await getConcept(w.handle.db, w.ctx.principal, equiv()))!;
    expect(view.neededBy.map((n) => n.title)).toEqual(["Simplest form"]);
  });
});

describe("Phase 60: references", () => {
  it("a textbook reference never holds the book's text", async () => {
    await expect(
      createReference(w.handle.db, w.ctx.teacherA, {
        kind: "textbook",
        title: "Maths Class 5",
        board: "CBSE",
        edition: "2024",
        pageFrom: 40,
        pageTo: 44,
        excerpt: "Copied chapter text",
        note: "",
        url: "",
      }),
    ).rejects.toBeInstanceOf(ZodError);
    const { id } = await createReference(w.handle.db, w.ctx.teacherA, {
      kind: "textbook",
      title: "Maths Class 5",
      subjectId: w.ids.maths,
      board: "CBSE",
      edition: "2024",
      pageFrom: 40,
      pageTo: 44,
      excerpt: "",
      note: "Chapter on fractions",
      url: "",
    });
    w.ids.book = id;
    await expect(
      w.sql(
        "update resource_references set excerpt = 'Copied text' where id = $1",
        [id],
      ),
    ).rejects.toThrow(/resource_references_no_book_text/);
  });

  it("drafts are the author's; published references are frozen; archive only", async () => {
    expect(
      await getReference(w.handle.db, w.ctx.teacherB, w.ids.book!),
    ).toBeNull();
    await expect(
      publishReference(w.handle.db, w.ctx.teacherB, w.ids.book!),
    ).rejects.toBeInstanceOf(CurriculumNotFoundError);
    await publishReference(w.handle.db, w.ctx.teacherA, w.ids.book!);
    expect(
      (await getReference(w.handle.db, w.ctx.teacherB, w.ids.book!))?.status,
    ).toBe("published");
    await expect(
      updateReferenceDraft(w.handle.db, w.ctx.teacherA, w.ids.book!, {
        kind: "textbook",
        title: "Changed",
        excerpt: "",
        note: "",
        url: "",
        board: "",
        edition: "",
      }),
    ).rejects.toBeInstanceOf(CurriculumStateError);
    await expect(
      w.sql("update resource_references set title = 'Changed' where id = $1", [
        w.ids.book,
      ]),
    ).rejects.toThrow(/cannot change/);
    await expect(
      w.sql("delete from resource_references where id = $1", [w.ids.book]),
    ).rejects.toThrow(/never deleted/);
  });

  it("AI processing needs recorded authorised use and the owner's switch", async () => {
    await expect(
      referenceForProcessing(w.handle.db, w.ctx.teacherA, w.ids.book!),
    ).rejects.toMatchObject({ reason: "no_authorised_use" });
    await expect(
      authoriseReference(w.handle.db, w.ctx.teacherA, w.ids.book!, {
        use: "publisher_licence",
      }),
    ).rejects.toBeInstanceOf(AccessDeniedError);
    await authoriseReference(w.handle.db, w.ctx.principal, w.ids.book!, {
      use: "publisher_licence",
    });
    await expect(
      authoriseReference(w.handle.db, w.ctx.principal, w.ids.book!, {
        use: "open_licence",
      }),
    ).rejects.toBeInstanceOf(CurriculumStateError);
    const refused = referenceForProcessing(
      w.handle.db,
      w.ctx.teacherA,
      w.ids.book!,
    );
    await expect(refused).rejects.toBeInstanceOf(ReferenceUseStateError);
    await expect(refused).rejects.toMatchObject({ reason: "switched_off" });
    await w.enable("education.resource_processing");
    const usable = await referenceForProcessing(
      w.handle.db,
      w.ctx.teacherA,
      w.ids.book!,
    );
    expect(usable).toMatchObject({
      kind: "textbook",
      pages: "40–44",
      excerpt: "",
    });
    // A teacher's own worksheet: teacher-authored when created, usable once published.
    const { id } = await createReference(w.handle.db, w.ctx.teacherA, {
      kind: "worksheet",
      title: "Equivalent fractions strips",
      board: "",
      edition: "",
      excerpt:
        "Fold a strip into 2, then 4. Shade one half. How many quarters?",
      note: "",
      url: "",
      ownWork: true,
    });
    await expect(
      referenceForProcessing(w.handle.db, w.ctx.teacherA, id),
    ).rejects.toMatchObject({ reason: "not_published" });
    await publishReference(w.handle.db, w.ctx.teacherA, id);
    expect(
      (await referenceForProcessing(w.handle.db, w.ctx.teacherA, id)).excerpt,
    ).toContain("Fold a strip");
    w.ids.sheet = id;
  });

  it("attaches to the teacher's own accepted lesson concepts only", async () => {
    const record = (await getLessonRecord(
      w.handle.db,
      w.ctx.teacherA,
      w.ids.record!,
    ))!;
    const lessonConcept = record.concepts.find(
      (x) => x.title === "Equivalent fractions",
    )!;
    await expect(
      attachReference(w.handle.db, w.ctx.teacherB, lessonConcept.id, {
        referenceId: w.ids.sheet!,
        pages: "",
      }),
    ).rejects.toBeInstanceOf(CurriculumNotFoundError);
    await attachReference(w.handle.db, w.ctx.teacherA, lessonConcept.id, {
      referenceId: w.ids.book!,
      pages: "p. 42",
    });
    const view = (await getConcept(w.handle.db, w.ctx.principal, equiv()))!;
    expect(view.references).toEqual([
      expect.objectContaining({ id: w.ids.book, pages: "p. 42" }),
    ]);
    // An archived reference stays readable where it was used, but cannot be attached again.
    await archiveReference(w.handle.db, w.ctx.teacherA, w.ids.sheet!);
    await expect(
      attachReference(w.handle.db, w.ctx.teacherA, lessonConcept.id, {
        referenceId: w.ids.sheet!,
        pages: "",
      }),
    ).rejects.toThrow(/published reference/);
  });

  it("coverage shows objectives per concept", async () => {
    const coverage = (await getLessonCoverage(
      w.handle.db,
      w.ctx.coordinator,
      `section:${w.ids.sec5A}`,
      w.ids.maths!,
    ))!;
    const counts = Object.fromEntries(
      coverage.concepts.map((x) => [x.title, x.objectives]),
    );
    expect(counts).toEqual({
      "Fraction as part of a whole": 0,
      "Equivalent fractions": 2,
      "Simplest form": 1,
    });
  });
});

describe("Phase 60: institutes never mix", () => {
  it("another institute sees no concept or reference, and cannot use them", async () => {
    expect(await getConcept(w.handle.db, w.ctx.ownerBeta, equiv())).toBeNull();
    expect(
      await getReference(w.handle.db, w.ctx.ownerBeta, w.ids.book!),
    ).toBeNull();
    expect(await listReferences(w.handle.db, w.ctx.ownerBeta)).toEqual([]);
    expect(await listConcepts(w.handle.db, w.ctx.ownerBeta)).toEqual([]);
    await expect(
      referenceForProcessing(w.handle.db, w.ctx.ownerBeta, w.ids.book!),
    ).rejects.toBeInstanceOf(CurriculumNotFoundError);
    await expect(
      addObjective(w.handle.db, w.ctx.ownerBeta, equiv(), {
        statement: "Cross-institute write",
        evidenceType: "oral",
      }),
    ).rejects.toBeInstanceOf(FeatureOffError);
  });
});
