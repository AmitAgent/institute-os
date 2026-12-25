import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  sql,
  type SQL,
} from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import {
  CLASS_TEST_CATEGORIES,
  type ExaminationCategory,
  type ExaminationKind,
} from "@/lib/db/schema";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  assertCan,
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  ExaminationArchivedError,
  ExaminationHasMarksError,
  ExaminationNotFoundError,
  ExaminationTypeFixedError,
  ExamTargetUnavailableError,
  GradeScaleUnavailableError,
  PaperExistsError,
} from "./errors";
import {
  examinationSchema,
  examinationUpdateSchema,
  gradeScaleSchema,
  idSchema,
  paperSchema,
  paperUpdateSchema,
  type ExaminationInput,
  type ExaminationUpdateInput,
  type GradeScaleInput,
  type PaperInput,
  type PaperUpdateInput,
} from "./validators";

const gs = schema.gradeScales;
const band = schema.gradeScaleBands;
const ex = schema.examinations;
const paper = schema.examinationSubjects;
const cls = schema.schoolClasses;
const yr = schema.academicYears;
const bat = schema.coachingBatches;
const course = schema.coachingCourses;
const subj = schema.subjects;

const audit = (
  db: DbExecutor,
  context: AccessContext,
  action: string,
  resourceType: string,
  resourceId: string,
  values: {
    previousValues?: Record<string, unknown>;
    newValues?: Record<string, unknown>;
  },
) =>
  writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action,
    resourceType,
    resourceId,
    previousValues: values.previousValues ?? null,
    newValues: values.newValues ?? null,
    requestId: context.requestId ?? null,
  });

/** Staff who see every examination in their branches (and every result), not only the papers they mark. */
export function overseesExams(context: AccessContext): boolean {
  return (
    can(context, "exams.manage") ||
    can(context, "exams.approve") ||
    can(context, "exams.publish")
  );
}

// ---------------------------------------------------------------- grade scales

export type GradeBand = { minPercent: string; grade: string };
export type GradeScaleView = {
  id: string;
  name: string;
  passPercent: string;
  isDemo: boolean;
  archived: boolean;
  inUse: boolean;
  /** Highest first. */
  bands: GradeBand[];
};

/**
 * The demo scale offered when the institute has not given its own (ADR-0029). A CBSE-style nine-point layout with a
 * 33% pass; marked demo everywhere until the institute replaces it.
 */
export const DEMO_GRADE_SCALE: Readonly<{
  name: string;
  passPercent: string;
  bands: GradeBand[];
}> = Object.freeze({
  name: "Demo scale (replace with the institute's)",
  passPercent: "33",
  bands: [
    { minPercent: "91", grade: "A1" },
    { minPercent: "81", grade: "A2" },
    { minPercent: "71", grade: "B1" },
    { minPercent: "61", grade: "B2" },
    { minPercent: "51", grade: "C1" },
    { minPercent: "41", grade: "C2" },
    { minPercent: "33", grade: "D" },
    { minPercent: "0", grade: "E" },
  ],
});

export async function listGradeScales(
  db: DbExecutor,
  context: AccessContext,
  options: { includeArchived?: boolean } = {},
): Promise<GradeScaleView[]> {
  assertCan(context, "exams.read");
  const scales = await db
    .select({
      id: gs.id,
      name: gs.name,
      passPercent: gs.passPercent,
      isDemo: gs.isDemo,
      archivedAt: gs.archivedAt,
      inUse: sql<boolean>`exists (select 1 from ${ex} where ${ex.tenantId} = ${gs.tenantId} and ${ex.gradeScaleId} = ${gs.id})`,
    })
    .from(gs)
    .where(
      and(
        eq(gs.tenantId, context.tenantId),
        options.includeArchived ? undefined : isNull(gs.archivedAt),
      ),
    )
    .orderBy(asc(gs.name))
    .limit(100);
  if (scales.length === 0) return [];
  const bands = await db
    .select({
      scaleId: band.scaleId,
      minPercent: band.minPercent,
      grade: band.grade,
    })
    .from(band)
    .where(
      and(
        eq(band.tenantId, context.tenantId),
        inArray(
          band.scaleId,
          scales.map((s) => s.id),
        ),
      ),
    )
    .orderBy(desc(band.minPercent));
  return scales.map((s) => ({
    id: s.id,
    name: s.name,
    passPercent: s.passPercent,
    isDemo: s.isDemo,
    archived: s.archivedAt !== null,
    inUse: s.inUse,
    bands: bands
      .filter((b) => b.scaleId === s.id)
      .map((b) => ({ minPercent: b.minPercent, grade: b.grade })),
  }));
}

/** A grade scale with its bands. Needs `exams.manage`. */
export async function createGradeScale(
  db: Database,
  context: AccessContext,
  input: GradeScaleInput,
  options: { isDemo?: boolean } = {},
): Promise<{ id: string }> {
  assertCan(context, "exams.manage");
  const data = gradeScaleSchema.parse(input);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(gs)
      .values({
        tenantId: context.tenantId,
        name: data.name,
        passPercent: data.passPercent,
        isDemo: options.isDemo ?? false,
        createdByUserId: context.userId,
      })
      .returning({ id: gs.id });
    const id = row!.id;
    await tx.insert(band).values(
      data.bands.map((b) => ({
        tenantId: context.tenantId,
        scaleId: id,
        minPercent: b.minPercent,
        grade: b.grade,
      })),
    );
    await audit(tx, context, "grade_scale.created", "grade_scale", id, {
      newValues: { ...data, isDemo: options.isDemo ?? false },
    });
    return { id };
  });
}

/** Adds the demo scale (marked demo) unless it is already there. Needs `exams.manage`. */
export async function addDemoGradeScale(
  db: Database,
  context: AccessContext,
): Promise<{ id: string }> {
  assertCan(context, "exams.manage");
  const [existing] = await db
    .select({ id: gs.id })
    .from(gs)
    .where(
      and(
        eq(gs.tenantId, context.tenantId),
        sql`lower(${gs.name}) = lower(${DEMO_GRADE_SCALE.name})`,
      ),
    );
  if (existing) return existing;
  return createGradeScale(
    db,
    context,
    {
      ...DEMO_GRADE_SCALE,
      bands: [...DEMO_GRADE_SCALE.bands],
    },
    { isDemo: true },
  );
}

async function openScale(db: DbExecutor, tenantId: string, scaleId: string) {
  const [row] = await db
    .select({ id: gs.id })
    .from(gs)
    .where(
      and(eq(gs.tenantId, tenantId), eq(gs.id, scaleId), isNull(gs.archivedAt)),
    );
  if (!row) throw new GradeScaleUnavailableError();
}

// ---------------------------------------------------------------- examinations

export type ExaminationSummary = {
  id: string;
  kind: ExaminationKind;
  category: ExaminationCategory;
  name: string;
  /** The class and year, or the course and batch, joined by " · ". */
  groupLabel: string;
  branchId: string;
  branchName: string;
  startsOn: string | null;
  endsOn: string | null;
  archived: boolean;
  gradeScaleId: string;
  gradeScaleName: string;
  gradeScaleIsDemo: boolean;
  passPercent: string;
  paperCount: number;
};

const br = schema.branches;
const summaryColumns = {
  id: ex.id,
  kind: ex.kind,
  category: ex.category,
  name: ex.name,
  groupLabel: sql<string>`coalesce(${cls.name} || ' · ' || ${yr.name}, ${course.name} || ' · ' || ${bat.name})`,
  branchId: ex.branchId,
  branchName: br.name,
  startsOn: ex.startsOn,
  endsOn: ex.endsOn,
  archivedAt: ex.archivedAt,
  gradeScaleId: ex.gradeScaleId,
  gradeScaleName: gs.name,
  gradeScaleIsDemo: gs.isDemo,
  passPercent: gs.passPercent,
  paperCount: sql<number>`(select count(*)::int from ${paper} where ${paper.tenantId} = ${ex.tenantId} and ${paper.examinationId} = ${ex.id})`,
};

function summaryQuery(db: DbExecutor, where: SQL | undefined) {
  return db
    .select(summaryColumns)
    .from(ex)
    .innerJoin(br, and(eq(br.tenantId, ex.tenantId), eq(br.id, ex.branchId)))
    .innerJoin(
      gs,
      and(eq(gs.tenantId, ex.tenantId), eq(gs.id, ex.gradeScaleId)),
    )
    .leftJoin(cls, and(eq(cls.tenantId, ex.tenantId), eq(cls.id, ex.classId)))
    .leftJoin(
      yr,
      and(eq(yr.tenantId, ex.tenantId), eq(yr.id, ex.academicYearId)),
    )
    .leftJoin(bat, and(eq(bat.tenantId, ex.tenantId), eq(bat.id, ex.batchId)))
    .leftJoin(
      course,
      and(eq(course.tenantId, ex.tenantId), eq(course.id, ex.courseId)),
    )
    .where(where);
}

const toSummary = (
  row: Awaited<ReturnType<typeof summaryQuery>>[number],
): ExaminationSummary => {
  const { archivedAt, ...rest } = row;
  return { ...rest, archived: archivedAt !== null };
};

function branchFilter(context: AccessContext): SQL | undefined {
  const scope = context.branchScope;
  if (scope.kind === "all") return undefined;
  if (scope.branchIds.size === 0) return sql`false`;
  return inArray(ex.branchId, [...scope.branchIds]);
}

/** Examinations in the person's branches, newest first. Needs `exams.read` and oversight (manage, approve or publish). */
export async function listExaminations(
  db: DbExecutor,
  context: AccessContext,
  options: { includeArchived?: boolean } = {},
): Promise<ExaminationSummary[]> {
  assertCan(context, "exams.read");
  if (!overseesExams(context)) return [];
  const rows = await summaryQuery(
    db,
    and(
      eq(ex.tenantId, context.tenantId),
      branchFilter(context),
      options.includeArchived ? undefined : isNull(ex.archivedAt),
    ),
  )
    .orderBy(desc(ex.createdAt), asc(ex.id))
    .limit(200);
  return rows.map(toSummary);
}

export type PaperView = {
  id: string;
  subjectId: string;
  subjectName: string;
  maxMarks: string;
  passMarks: string | null;
  heldOn: string | null;
  hasMarks: boolean;
};

export type ExaminationDetail = ExaminationSummary & {
  branchProgramId: string;
  classId: string | null;
  academicYearId: string | null;
  courseId: string | null;
  batchId: string | null;
  hasMarks: boolean;
  papers: PaperView[];
};

/**
 * Whether marking has started on a paper (a mark sheet exists): its maximum and pass marks are then fixed. The outer
 * columns are written out with the table name: in a select from one table Drizzle leaves them bare, and bare
 * `tenant_id` and `id` inside the subquery would mean the mark sheet's own columns.
 */
export const paperHasMarks = () =>
  sql<boolean>`exists (select 1 from ${schema.markSheets} ms where ms.tenant_id = "examination_subjects"."tenant_id" and ms.examination_subject_id = "examination_subjects"."id")`;

/**
 * One examination with its papers, for oversight staff in its branch. Missing, another institute's or outside the
 * person's branches all give `ExaminationNotFoundError`.
 */
export async function getExamination(
  db: DbExecutor,
  context: AccessContext,
  examinationId: string,
): Promise<ExaminationDetail> {
  assertCan(context, "exams.read");
  const id = idSchema.safeParse(examinationId);
  if (!id.success || !overseesExams(context))
    throw new ExaminationNotFoundError();
  const [row] = await db
    .select({
      ...summaryColumns,
      branchProgramId: ex.branchProgramId,
      classId: ex.classId,
      academicYearId: ex.academicYearId,
      courseId: ex.courseId,
      batchId: ex.batchId,
    })
    .from(ex)
    .innerJoin(br, and(eq(br.tenantId, ex.tenantId), eq(br.id, ex.branchId)))
    .innerJoin(
      gs,
      and(eq(gs.tenantId, ex.tenantId), eq(gs.id, ex.gradeScaleId)),
    )
    .leftJoin(cls, and(eq(cls.tenantId, ex.tenantId), eq(cls.id, ex.classId)))
    .leftJoin(
      yr,
      and(eq(yr.tenantId, ex.tenantId), eq(yr.id, ex.academicYearId)),
    )
    .leftJoin(bat, and(eq(bat.tenantId, ex.tenantId), eq(bat.id, ex.batchId)))
    .leftJoin(
      course,
      and(eq(course.tenantId, ex.tenantId), eq(course.id, ex.courseId)),
    )
    .where(and(eq(ex.tenantId, context.tenantId), eq(ex.id, id.data)));
  if (!row || !canAccessBranch(context, row.branchId))
    throw new ExaminationNotFoundError();
  const papers = await db
    .select({
      id: paper.id,
      subjectId: paper.subjectId,
      subjectName: subj.name,
      maxMarks: paper.maxMarks,
      passMarks: paper.passMarks,
      heldOn: paper.heldOn,
      hasMarks: paperHasMarks(),
    })
    .from(paper)
    .innerJoin(
      subj,
      and(eq(subj.tenantId, paper.tenantId), eq(subj.id, paper.subjectId)),
    )
    .where(
      and(
        eq(paper.tenantId, context.tenantId),
        eq(paper.examinationId, id.data),
      ),
    )
    .orderBy(asc(subj.sortOrder), asc(subj.name));
  const { archivedAt, ...rest } = row;
  return {
    ...rest,
    archived: archivedAt !== null,
    hasMarks: papers.some((p) => p.hasMarks),
    papers,
  };
}

/** Locks the examination row for a change by a manager in its branch. */
async function lockExamForChange(
  db: DbExecutor,
  context: AccessContext,
  examinationId: string,
) {
  assertCan(context, "exams.manage");
  const id = idSchema.safeParse(examinationId);
  if (!id.success) throw new ExaminationNotFoundError();
  const [row] = await db
    .select()
    .from(ex)
    .where(and(eq(ex.tenantId, context.tenantId), eq(ex.id, id.data)))
    .for("update");
  if (!row || !canAccessBranch(context, row.branchId))
    throw new ExaminationNotFoundError();
  return row;
}

/**
 * A school exam for a class in an academic year, or a coaching test for a batch. Needs `exams.manage` and the
 * group's branch. The class or batch must be open (not archived).
 */
export async function createExamination(
  db: Database,
  context: AccessContext,
  input: ExaminationInput,
): Promise<{ id: string }> {
  assertCan(context, "exams.manage");
  const data = examinationSchema.parse(input);
  return db.transaction(async (tx) => {
    await openScale(tx, context.tenantId, data.gradeScaleId);
    let target: {
      branchProgramId: string;
      branchId: string;
      classId: string | null;
      academicYearId: string | null;
      courseId: string | null;
      batchId: string | null;
    };
    if (data.kind === "school") {
      const [c] = await tx
        .select({
          branchProgramId: cls.branchProgramId,
          branchId: cls.branchId,
        })
        .from(cls)
        .where(
          and(
            eq(cls.tenantId, context.tenantId),
            eq(cls.id, data.classId!),
            isNull(cls.archivedAt),
          ),
        );
      const [y] = await tx
        .select({ id: yr.id })
        .from(yr)
        .where(
          and(
            eq(yr.tenantId, context.tenantId),
            eq(yr.id, data.academicYearId!),
          ),
        );
      if (!c || !y) throw new ExamTargetUnavailableError();
      target = {
        ...c,
        classId: data.classId!,
        academicYearId: y.id,
        courseId: null,
        batchId: null,
      };
    } else {
      const [b] = await tx
        .select({
          courseId: bat.courseId,
          branchProgramId: course.branchProgramId,
          branchId: course.branchId,
        })
        .from(bat)
        .innerJoin(
          course,
          and(eq(course.tenantId, bat.tenantId), eq(course.id, bat.courseId)),
        )
        .where(
          and(
            eq(bat.tenantId, context.tenantId),
            eq(bat.id, data.batchId!),
            isNull(bat.archivedAt),
            isNull(course.archivedAt),
          ),
        );
      if (!b) throw new ExamTargetUnavailableError();
      target = {
        branchProgramId: b.branchProgramId,
        branchId: b.branchId,
        classId: null,
        academicYearId: null,
        courseId: b.courseId,
        batchId: data.batchId!,
      };
    }
    if (!canAccessBranch(context, target.branchId))
      throw new ExamTargetUnavailableError();
    const [row] = await tx
      .insert(ex)
      .values({
        tenantId: context.tenantId,
        kind: data.kind,
        category: data.category as ExaminationCategory,
        name: data.name,
        gradeScaleId: data.gradeScaleId,
        startsOn: data.startsOn,
        endsOn: data.endsOn,
        createdByUserId: context.userId,
        ...target,
      })
      .returning({ id: ex.id });
    await audit(tx, context, "examination.created", "examination", row!.id, {
      newValues: { ...data, ...target },
    });
    return { id: row!.id };
  });
}

async function examHasMarks(
  db: DbExecutor,
  tenantId: string,
  examinationId: string,
) {
  const [row] = await db
    .select({ yes: sql<boolean>`true` })
    .from(paper)
    .where(
      and(
        eq(paper.tenantId, tenantId),
        eq(paper.examinationId, examinationId),
        paperHasMarks(),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Name, type, dates and (until marks exist) the grade scale. Needs `exams.manage` and the branch. */
export async function updateExamination(
  db: Database,
  context: AccessContext,
  examinationId: string,
  input: ExaminationUpdateInput,
): Promise<void> {
  const data = examinationUpdateSchema.parse(input);
  await db.transaction(async (tx) => {
    const before = await lockExamForChange(tx, context, examinationId);
    if (before.archivedAt) throw new ExaminationArchivedError();
    const check = examinationSchema.safeParse({
      kind: before.kind,
      category: data.category,
      name: data.name,
      classId: before.classId ?? undefined,
      academicYearId: before.academicYearId ?? undefined,
      batchId: before.batchId ?? undefined,
      gradeScaleId: data.gradeScaleId,
      startsOn: data.startsOn,
      endsOn: data.endsOn,
    });
    if (!check.success) throw check.error;
    const isClassTest = (category: string) =>
      (CLASS_TEST_CATEGORIES as readonly string[]).includes(category);
    if (isClassTest(before.category) && !isClassTest(data.category)) {
      const [shared] = await tx
        .select({ id: schema.classTestShares.id })
        .from(schema.classTestShares)
        .innerJoin(
          schema.examinationSubjects,
          and(
            eq(
              schema.examinationSubjects.tenantId,
              schema.classTestShares.tenantId,
            ),
            eq(
              schema.examinationSubjects.id,
              schema.classTestShares.examinationSubjectId,
            ),
          ),
        )
        .where(
          and(
            eq(schema.classTestShares.tenantId, context.tenantId),
            eq(schema.examinationSubjects.examinationId, before.id),
          ),
        )
        .limit(1);
      if (shared) throw new ExaminationTypeFixedError();
    }
    if (data.gradeScaleId !== before.gradeScaleId) {
      await openScale(tx, context.tenantId, data.gradeScaleId);
      if (await examHasMarks(tx, context.tenantId, before.id))
        throw new ExaminationHasMarksError();
    }
    await tx
      .update(ex)
      .set({
        category: data.category as ExaminationCategory,
        name: data.name,
        gradeScaleId: data.gradeScaleId,
        startsOn: data.startsOn,
        endsOn: data.endsOn,
      })
      .where(and(eq(ex.tenantId, context.tenantId), eq(ex.id, before.id)));
    await audit(tx, context, "examination.updated", "examination", before.id, {
      previousValues: {
        category: before.category,
        name: before.name,
        gradeScaleId: before.gradeScaleId,
        startsOn: before.startsOn,
        endsOn: before.endsOn,
      },
      newValues: data,
    });
  });
}

/** Hides the examination from lists. Its marks stay. Needs `exams.manage` and the branch. */
export async function archiveExamination(
  db: Database,
  context: AccessContext,
  examinationId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const before = await lockExamForChange(tx, context, examinationId);
    if (before.archivedAt) return;
    await tx
      .update(ex)
      .set({ archivedAt: sql`now()` })
      .where(and(eq(ex.tenantId, context.tenantId), eq(ex.id, before.id)));
    await audit(
      tx,
      context,
      "examination.archived",
      "examination",
      before.id,
      {},
    );
  });
}

// ---------------------------------------------------------------- papers

/**
 * Adds a subject paper. The subject must belong to the examination's branch-program and be open; for a coaching test
 * it must also be one of the course's subjects.
 */
export async function addPaper(
  db: Database,
  context: AccessContext,
  examinationId: string,
  input: PaperInput,
): Promise<{ id: string }> {
  const data = paperSchema.parse(input);
  return db.transaction(async (tx) => {
    const exam = await lockExamForChange(tx, context, examinationId);
    if (exam.archivedAt) throw new ExaminationArchivedError();
    const [s] = await tx
      .select({ id: subj.id })
      .from(subj)
      .where(
        and(
          eq(subj.tenantId, context.tenantId),
          eq(subj.id, data.subjectId),
          eq(subj.branchProgramId, exam.branchProgramId),
          isNull(subj.archivedAt),
          exam.courseId
            ? sql`exists (select 1 from ${schema.coachingCourseSubjects} cs where cs.tenant_id = ${subj.tenantId}
                and cs.subject_id = ${subj.id} and cs.course_id = ${exam.courseId})`
            : undefined,
          // A class with a subject list takes papers only from it (ADR-0087).
          exam.classId
            ? sql`(not exists (select 1 from class_subjects k where k.tenant_id = ${subj.tenantId}
                and k.class_id = ${exam.classId})
              or exists (select 1 from class_subjects k where k.tenant_id = ${subj.tenantId}
                and k.class_id = ${exam.classId} and k.subject_id = ${subj.id}))`
            : undefined,
        ),
      );
    if (!s) throw new ExamTargetUnavailableError();
    const [taken] = await tx
      .select({ id: paper.id })
      .from(paper)
      .where(
        and(
          eq(paper.tenantId, context.tenantId),
          eq(paper.examinationId, exam.id),
          eq(paper.subjectId, data.subjectId),
        ),
      );
    if (taken) throw new PaperExistsError();
    const [row] = await tx
      .insert(paper)
      .values({
        tenantId: context.tenantId,
        examinationId: exam.id,
        branchProgramId: exam.branchProgramId,
        branchId: exam.branchId,
        subjectId: data.subjectId,
        maxMarks: data.maxMarks,
        passMarks: data.passMarks,
        heldOn: data.heldOn,
      })
      .returning({ id: paper.id });
    await audit(
      tx,
      context,
      "examination.paper_added",
      "examination",
      exam.id,
      {
        newValues: { paperId: row!.id, ...data },
      },
    );
    return { id: row!.id };
  });
}

async function lockPaper(
  db: DbExecutor,
  context: AccessContext,
  paperId: string,
) {
  const id = idSchema.safeParse(paperId);
  if (!id.success) throw new ExaminationNotFoundError();
  const [p] = await db
    .select({ examinationId: paper.examinationId })
    .from(paper)
    .where(and(eq(paper.tenantId, context.tenantId), eq(paper.id, id.data)));
  if (!p) throw new ExaminationNotFoundError();
  const exam = await lockExamForChange(db, context, p.examinationId);
  if (exam.archivedAt) throw new ExaminationArchivedError();
  const [row] = await db
    .select({
      id: paper.id,
      maxMarks: paper.maxMarks,
      passMarks: paper.passMarks,
      heldOn: paper.heldOn,
      hasMarks: paperHasMarks(),
    })
    .from(paper)
    .where(and(eq(paper.tenantId, context.tenantId), eq(paper.id, id.data)))
    .for("update");
  return { exam, paper: row! };
}

/** Maximum and pass marks change only while the paper has no marks; the date can always change. */
export async function updatePaper(
  db: Database,
  context: AccessContext,
  paperId: string,
  input: PaperUpdateInput,
): Promise<void> {
  const data = paperUpdateSchema.parse(input);
  await db.transaction(async (tx) => {
    const { exam, paper: before } = await lockPaper(tx, context, paperId);
    const marksChange =
      Number(before.maxMarks) !== Number(data.maxMarks) ||
      (before.passMarks === null ? null : Number(before.passMarks)) !==
        (data.passMarks === null ? null : Number(data.passMarks));
    if (marksChange && before.hasMarks) throw new ExaminationHasMarksError();
    await tx
      .update(paper)
      .set({
        maxMarks: data.maxMarks,
        passMarks: data.passMarks,
        heldOn: data.heldOn,
      })
      .where(
        and(eq(paper.tenantId, context.tenantId), eq(paper.id, before.id)),
      );
    await audit(
      tx,
      context,
      "examination.paper_updated",
      "examination",
      exam.id,
      {
        previousValues: {
          paperId: before.id,
          maxMarks: before.maxMarks,
          passMarks: before.passMarks,
          heldOn: before.heldOn,
        },
        newValues: { paperId: before.id, ...data },
      },
    );
  });
}

/** Removes a paper that has no marks. */
export async function removePaper(
  db: Database,
  context: AccessContext,
  paperId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const { exam, paper: before } = await lockPaper(tx, context, paperId);
    if (before.hasMarks) throw new ExaminationHasMarksError();
    await tx
      .delete(paper)
      .where(
        and(eq(paper.tenantId, context.tenantId), eq(paper.id, before.id)),
      );
    await audit(
      tx,
      context,
      "examination.paper_removed",
      "examination",
      exam.id,
      {
        previousValues: { paperId: before.id, maxMarks: before.maxMarks },
      },
    );
  });
}
