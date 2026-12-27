import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type { MarkSheetStatus } from "@/lib/db/schema";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  assertCan,
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  ExaminationNotFoundError,
  MarkSheetStateError,
  MarkSheetUnavailableError,
  MarksIncompleteError,
  MarksOverMaximumError,
  SelfApprovalError,
} from "./errors";
import {
  evaluate,
  toHundredths,
  total,
  type Evaluation,
  type MarkInput,
  type PaperRules,
} from "./grading";
import {
  findSheet,
  loadPaper,
  markEntriesSchema,
  paperRules,
  readableSheet,
  sheetGroupOf,
  writeDraftMarks,
  type MarkEntry,
} from "./marks";
import {
  afterPublish,
  releaseIfReady,
  type ReleaseOutcome,
} from "./publications";
import { mayCorrectOwnShare, shareCorrection } from "./class-test-shares";
import { getExamination } from "./setup";
import { idSchema, marksValueSchema } from "./validators";

/**
 * Sheet states, the separate approver and corrections (Phase 22B.1, ADR-0029).
 *
 * draft → submitted (`exams.enter`, the subject teacher, every student marked or absent)
 *       → in_review (`exams.approve`, shown as "Approved, awaiting publication")
 *       → published (`exams.publish`).
 * The approver and the publisher may not be anyone who submitted the sheet, entered a mark on it or corrected one.
 * After submission a mark changes only through a correction: `exams.approve` before publication, `exams.publish`
 * after. The database (migrations 0030 and 0031) enforces the order of states and refuses any other change.
 */
const sheet = schema.markSheets;
const mk = schema.marks;
const corr = schema.markCorrections;
const users = schema.users;
const stu = schema.students;
const en = schema.studentEnrollments;

const audit = (
  db: DbExecutor,
  context: AccessContext,
  action: string,
  sheetId: string,
  values: Record<string, unknown> = {},
) =>
  writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action,
    resourceType: "mark_sheet",
    resourceId: sheetId,
    newValues: values,
    requestId: context.requestId ?? null,
  });

/** Saves the given entries and submits the sheet. Every student on the roster must be marked or absent. */
export async function submitMarkSheet(
  db: Database,
  context: AccessContext,
  sheetId: string,
  entries: MarkEntry[] = [],
): Promise<void> {
  assertCan(context, "exams.enter");
  const data = markEntriesSchema.parse(entries);
  await db.transaction(async (tx) => {
    const { s, roster } = await writeDraftMarks(tx, db, context, sheetId, data);
    const saved = await tx
      .select({ enrollmentId: mk.enrollmentId })
      .from(mk)
      .where(and(eq(mk.tenantId, context.tenantId), eq(mk.markSheetId, s.id)));
    const marked = new Set(saved.map((r) => r.enrollmentId));
    const missing = roster.filter((r) => !marked.has(r.enrollmentId)).length;
    if (roster.length === 0 || missing > 0)
      throw new MarksIncompleteError(missing);
    await tx
      .update(sheet)
      .set({
        status: "submitted",
        submittedByUserId: context.userId,
        submittedAt: sql`now()`,
      })
      .where(and(eq(sheet.tenantId, context.tenantId), eq(sheet.id, s.id)));
    await audit(tx, context, "marks.submitted", s.id, {
      students: roster.length,
    });
  });
}

/** Has this person submitted the sheet, entered any of its marks, or corrected any? */
export async function touchedSheet(
  db: DbExecutor,
  context: AccessContext,
  s: { id: string; submittedByUserId: string | null },
): Promise<boolean> {
  if (s.submittedByUserId === context.userId) return true;
  const [row] = await db
    .select({ yes: sql<boolean>`true` })
    .from(mk)
    .where(
      and(
        eq(mk.tenantId, context.tenantId),
        eq(mk.markSheetId, s.id),
        or(
          eq(mk.enteredByUserId, context.userId),
          // Outer columns written with the table name: Drizzle leaves them bare in a one-table select.
          sql`exists (select 1 from ${corr} c where c.tenant_id = "marks"."tenant_id" and c.mark_id = "marks"."id"
            and c.corrected_by_user_id = ${context.userId})`,
        ),
      ),
    )
    .limit(1);
  return Boolean(row);
}

async function lockForReview(
  tx: DbExecutor,
  context: AccessContext,
  sheetId: string,
  expected: MarkSheetStatus,
  wrongState: string,
) {
  const s = await findSheet(tx, context.tenantId, sheetId, "update");
  if (!s || !canAccessBranch(context, s.branchId))
    throw new MarkSheetUnavailableError();
  if (s.status !== expected) throw new MarkSheetStateError(wrongState);
  if (await touchedSheet(tx, context, s)) throw new SelfApprovalError();
  return s;
}

/** submitted → in review. Needs `exams.approve`, the branch, and not to have entered, submitted or corrected it. */
export async function approveMarkSheet(
  db: Database,
  context: AccessContext,
  sheetId: string,
): Promise<void> {
  assertCan(context, "exams.approve");
  await db.transaction(async (tx) => {
    const s = await lockForReview(
      tx,
      context,
      sheetId,
      "submitted",
      "Only submitted marks can be approved.",
    );
    await tx
      .update(sheet)
      .set({
        status: "in_review",
        approvedByUserId: context.userId,
        approvedAt: sql`now()`,
      })
      .where(and(eq(sheet.tenantId, context.tenantId), eq(sheet.id, s.id)));
    await audit(tx, context, "marks.approved", s.id);
  });
}

/**
 * in review → published. Needs `exams.publish`, the branch, and not to have entered, submitted or corrected it. When it
 * was the last unpublished sheet of its class or batch, the results are released (Phase 40) and that is returned.
 */
export async function publishMarkSheet(
  db: Database,
  context: AccessContext,
  sheetId: string,
): Promise<ReleaseOutcome | null> {
  assertCan(context, "exams.publish");
  const released = await db.transaction(async (tx) => {
    const s = await lockForReview(
      tx,
      context,
      sheetId,
      "in_review",
      "Only approved marks can be published.",
    );
    await tx
      .update(sheet)
      .set({
        status: "published",
        publishedByUserId: context.userId,
        publishedAt: sql`now()`,
      })
      .where(and(eq(sheet.tenantId, context.tenantId), eq(sheet.id, s.id)));
    await audit(tx, context, "marks.published", s.id);
    // Phase 40: the last sheet of the class or batch releases its results to parents (version 1).
    const [p] = await tx
      .select({ examinationId: schema.examinationSubjects.examinationId })
      .from(schema.examinationSubjects)
      .where(
        and(
          eq(schema.examinationSubjects.tenantId, context.tenantId),
          eq(schema.examinationSubjects.id, s.examinationSubjectId),
        ),
      );
    return releaseIfReady(
      tx,
      {
        tenantId: context.tenantId,
        userId: context.userId,
        examinationId: p!.examinationId,
      },
      sheetGroupOf(s),
    );
  });
  // After the commit: automatic parent notification, if the institute turned it on. Never undoes the publish.
  await afterPublish(db, released);
  return released;
}

export const correctionSchema = z
  .object({
    markId: idSchema,
    absent: z.boolean(),
    marks: z
      .preprocess(
        (v) => (typeof v === "string" && v.trim() === "" ? null : v),
        marksValueSchema.nullable(),
      )
      .optional()
      .transform((v) => v ?? null),
    reason: z
      .string()
      .trim()
      .min(3, "Give a reason of at least 3 characters.")
      .max(300, "Keep the reason to 300 characters."),
  })
  .superRefine((c, ctx) => {
    if (c.absent && c.marks !== null)
      ctx.addIssue({
        code: "custom",
        path: ["marks"],
        message:
          "You ticked Absent and also entered marks. Clear the marks, or untick Absent.",
      });
    if (!c.absent && c.marks === null)
      ctx.addIssue({
        code: "custom",
        path: ["marks"],
        message: "Enter the correct marks, or tick absent.",
      });
  });
export type CorrectionInput = z.input<typeof correctionSchema>;

/**
 * Corrects one mark on a submitted, approved or published sheet: writes a `mark_corrections` row (old value, new
 * value, reason) and applies it. Before publication needs `exams.approve`; after, `exams.publish`. Branch checked.
 * One exception (ADR-0089): the subject teacher corrects a class-test mark they shared with parents until the sheet is
 * approved. A correction to a mark parents already see through a share replaces it there, in the same transaction.
 */
export async function correctMark(
  db: Database,
  context: AccessContext,
  input: CorrectionInput,
): Promise<{ id: string }> {
  assertCan(context, "exams.read");
  const data = correctionSchema.parse(input);
  return db.transaction(async (tx) => {
    const [mark] = await tx
      .select({
        id: mk.id,
        markSheetId: mk.markSheetId,
        absent: mk.absent,
        marks: mk.marksObtained,
      })
      .from(mk)
      .where(and(eq(mk.tenantId, context.tenantId), eq(mk.id, data.markId)));
    if (!mark) throw new MarkSheetUnavailableError();
    const s = await findSheet(tx, context.tenantId, mark.markSheetId, "update");
    if (!s || !canAccessBranch(context, s.branchId))
      throw new MarkSheetUnavailableError();
    if (s.status === "draft")
      throw new MarkSheetStateError(
        "Draft marks are changed by the teacher, not corrected.",
      );
    const needed = s.status === "published" ? "exams.publish" : "exams.approve";
    if (
      !can(context, needed) &&
      !(await mayCorrectOwnShare(tx, context, s, mark.id))
    )
      assertCan(context, needed);
    const p = await loadPaper(tx, context.tenantId, s.examinationSubjectId);
    if (
      p &&
      data.marks !== null &&
      toHundredths(data.marks) > toHundredths(p.maxMarks)
    )
      throw new MarksOverMaximumError(String(Number(p.maxMarks)));
    const newMarks = data.absent ? null : data.marks;
    if (
      mark.absent === data.absent &&
      (mark.marks === null ? null : toHundredths(mark.marks)) ===
        (newMarks === null ? null : toHundredths(newMarks))
    )
      throw new MarkSheetStateError("The correction is the same as the mark.");
    const [row] = await tx
      .insert(corr)
      .values({
        tenantId: context.tenantId,
        markId: mark.id,
        markSheetId: s.id,
        previousAbsent: mark.absent,
        previousMarks: mark.marks,
        newAbsent: data.absent,
        newMarks,
        sheetStatus: s.status,
        reason: data.reason,
        correctedByUserId: context.userId,
      })
      .returning({ id: corr.id });
    await tx
      .update(mk)
      .set({
        absent: data.absent,
        marksObtained: newMarks,
        correctionId: row!.id,
      })
      .where(and(eq(mk.tenantId, context.tenantId), eq(mk.id, mark.id)));
    await audit(tx, context, "marks.corrected", s.id, {
      markId: mark.id,
      correctionId: row!.id,
      previous: { absent: mark.absent, marks: mark.marks },
      next: { absent: data.absent, marks: newMarks },
      sheetStatus: s.status,
    });
    await shareCorrection(tx, context, s, mark.id);
    return { id: row!.id };
  });
}

export type CorrectionView = {
  id: string;
  studentName: string;
  previousAbsent: boolean;
  previousMarks: string | null;
  newAbsent: boolean;
  newMarks: string | null;
  sheetStatus: MarkSheetStatus;
  reason: string;
  correctedBy: string;
  correctedAt: Date;
};

/** The correction history of a sheet, oldest first, for anyone who may read the sheet; null otherwise. */
export async function listSheetCorrections(
  db: Database,
  context: AccessContext,
  sheetId: string,
): Promise<CorrectionView[] | null> {
  const found = await readableSheet(db, context, sheetId);
  if (!found) return null;
  const rows = await db
    .select({
      id: corr.id,
      studentName: stu.fullName,
      previousAbsent: corr.previousAbsent,
      previousMarks: corr.previousMarks,
      newAbsent: corr.newAbsent,
      newMarks: corr.newMarks,
      sheetStatus: corr.sheetStatus,
      reason: corr.reason,
      correctedBy: users.name,
      correctedAt: corr.correctedAt,
    })
    .from(corr)
    .innerJoin(mk, and(eq(mk.tenantId, corr.tenantId), eq(mk.id, corr.markId)))
    .innerJoin(
      en,
      and(eq(en.tenantId, mk.tenantId), eq(en.id, mk.enrollmentId)),
    )
    .innerJoin(
      stu,
      and(eq(stu.tenantId, en.tenantId), eq(stu.id, en.studentId)),
    )
    .innerJoin(users, eq(users.id, corr.correctedByUserId))
    .where(
      and(
        eq(corr.tenantId, context.tenantId),
        eq(corr.markSheetId, found.s.id),
      ),
    )
    .orderBy(asc(corr.correctedAt), asc(corr.id));
  return rows.map((r) => ({
    ...r,
    sheetStatus: r.sheetStatus as MarkSheetStatus,
  }));
}

/** A whole examination of a large institute fits: 60 classes with 12 papers each are 720 sheets. */
const REVIEW_QUEUE_LIMIT = 2000;

export type ReviewItem = {
  sheetId: string;
  status: MarkSheetStatus;
  examName: string;
  subjectName: string;
  /** `section:<id>` or `batch:<id>`. */
  groupKey: string;
  groupLabel: string;
  branchName: string;
  submittedAt: Date | null;
};

/**
 * Sheets waiting for this person: submitted ones to approve (`exams.approve`) and approved ones to publish
 * (`exams.publish`), in their branches, oldest first. Sheets they entered, submitted or corrected are left out.
 */
export async function listReviewQueue(
  db: Database,
  context: AccessContext,
): Promise<ReviewItem[]> {
  const states: MarkSheetStatus[] = [];
  if (can(context, "exams.approve")) states.push("submitted");
  if (can(context, "exams.publish")) states.push("in_review");
  if (states.length === 0) return [];
  const paper = schema.examinationSubjects;
  const ex = schema.examinations;
  const subj = schema.subjects;
  const br = schema.branches;
  const sec = schema.schoolSections;
  const cls = schema.schoolClasses;
  const bat = schema.coachingBatches;
  const course = schema.coachingCourses;
  const scope = context.branchScope;
  const rows = await db
    .select({
      sheetId: sheet.id,
      status: sheet.status,
      examName: ex.name,
      subjectName: subj.name,
      groupKey: sql<string>`coalesce('section:' || ${sheet.sectionId}, 'batch:' || ${sheet.batchId})`,
      groupLabel: sql<string>`coalesce(${cls.name} || ' ' || ${sec.name}, ${course.name} || ' – ' || ${bat.name})`,
      branchName: br.name,
      submittedAt: sheet.submittedAt,
    })
    .from(sheet)
    .innerJoin(
      paper,
      and(
        eq(paper.tenantId, sheet.tenantId),
        eq(paper.id, sheet.examinationSubjectId),
      ),
    )
    .innerJoin(
      ex,
      and(eq(ex.tenantId, paper.tenantId), eq(ex.id, paper.examinationId)),
    )
    .innerJoin(
      subj,
      and(eq(subj.tenantId, paper.tenantId), eq(subj.id, paper.subjectId)),
    )
    .innerJoin(
      br,
      and(eq(br.tenantId, sheet.tenantId), eq(br.id, sheet.branchId)),
    )
    .leftJoin(
      sec,
      and(eq(sec.tenantId, sheet.tenantId), eq(sec.id, sheet.sectionId)),
    )
    .leftJoin(cls, and(eq(cls.tenantId, sec.tenantId), eq(cls.id, sec.classId)))
    .leftJoin(
      bat,
      and(eq(bat.tenantId, sheet.tenantId), eq(bat.id, sheet.batchId)),
    )
    .leftJoin(
      course,
      and(eq(course.tenantId, bat.tenantId), eq(course.id, bat.courseId)),
    )
    .where(
      and(
        eq(sheet.tenantId, context.tenantId),
        inArray(sheet.status, states),
        scope.kind === "all"
          ? undefined
          : scope.branchIds.size === 0
            ? sql`false`
            : inArray(sheet.branchId, [...scope.branchIds]),
        sql`${sheet.submittedByUserId} is distinct from ${context.userId}`,
        sql`not exists (select 1 from ${mk} m where m.tenant_id = ${sheet.tenantId} and m.mark_sheet_id = ${sheet.id}
          and (m.entered_by_user_id = ${context.userId} or exists (select 1 from ${corr} c where c.tenant_id = m.tenant_id
          and c.mark_id = m.id and c.corrected_by_user_id = ${context.userId})))`,
      ),
    )
    .orderBy(asc(sheet.submittedAt), desc(sheet.id))
    .limit(REVIEW_QUEUE_LIMIT);
  return rows.map((r) => ({ ...r, status: r.status as MarkSheetStatus }));
}

export type ResultRow = {
  enrollmentId: string;
  fullName: string;
  admissionNumber: string | null;
  groupLabel: string;
  /** By paper id; null when the paper has no mark for this student. */
  papers: Record<string, Evaluation | null>;
  total: ReturnType<typeof total>;
};

export type ExamResults = {
  papers: { id: string; subjectName: string; maxMarks: string }[];
  rows: ResultRow[];
  /** Sheets per state across the examination. */
  states: Record<MarkSheetStatus, number>;
};

/**
 * The staff result view (22B.2): every student with marks in the examination, by paper, with a total that counts an
 * absence as 0 out of the paper's maximum. Oversight staff in the examination's branch only; null otherwise.
 * Draft marks are included and the sheet states are returned, so the screen can say what is not final.
 */
export async function getExamResults(
  db: Database,
  context: AccessContext,
  examinationId: string,
): Promise<ExamResults | null> {
  let exam;
  try {
    exam = await getExamination(db, context, examinationId);
  } catch (error) {
    if (error instanceof ExaminationNotFoundError) return null;
    throw error;
  }
  const paperIds = exam.papers.map((p) => p.id);
  const states: Record<MarkSheetStatus, number> = {
    draft: 0,
    submitted: 0,
    in_review: 0,
    published: 0,
  };
  if (paperIds.length === 0) return { papers: [], rows: [], states };
  const sec = schema.schoolSections;
  const cls = schema.schoolClasses;
  const bat = schema.coachingBatches;
  const course = schema.coachingCourses;
  const sheets = await db
    .select({ status: sheet.status })
    .from(sheet)
    .where(
      and(
        eq(sheet.tenantId, context.tenantId),
        inArray(sheet.examinationSubjectId, paperIds),
      ),
    );
  for (const s of sheets) states[s.status as MarkSheetStatus] += 1;
  const marks = await db
    .select({
      paperId: mk.examinationSubjectId,
      enrollmentId: mk.enrollmentId,
      absent: mk.absent,
      marks: mk.marksObtained,
      fullName: stu.fullName,
      admissionNumber: stu.admissionNumber,
      groupLabel: sql<string>`coalesce(${cls.name} || ' ' || ${sec.name}, ${course.name} || ' – ' || ${bat.name})`,
    })
    .from(mk)
    .innerJoin(
      sheet,
      and(eq(sheet.tenantId, mk.tenantId), eq(sheet.id, mk.markSheetId)),
    )
    .innerJoin(
      en,
      and(eq(en.tenantId, mk.tenantId), eq(en.id, mk.enrollmentId)),
    )
    .innerJoin(
      stu,
      and(eq(stu.tenantId, en.tenantId), eq(stu.id, en.studentId)),
    )
    .leftJoin(
      sec,
      and(eq(sec.tenantId, sheet.tenantId), eq(sec.id, sheet.sectionId)),
    )
    .leftJoin(cls, and(eq(cls.tenantId, sec.tenantId), eq(cls.id, sec.classId)))
    .leftJoin(
      bat,
      and(eq(bat.tenantId, sheet.tenantId), eq(bat.id, sheet.batchId)),
    )
    .leftJoin(
      course,
      and(eq(course.tenantId, bat.tenantId), eq(course.id, bat.courseId)),
    )
    .where(
      and(
        eq(mk.tenantId, context.tenantId),
        inArray(mk.examinationSubjectId, paperIds),
      ),
    )
    .orderBy(asc(stu.fullName), asc(en.id))
    .limit(5000);
  const rules = new Map<string, PaperRules>();
  for (const p of exam.papers) {
    rules.set(
      p.id,
      await paperRules(db, context.tenantId, {
        maxMarks: p.maxMarks,
        passMarks: p.passMarks,
        passPercent: exam.passPercent,
        gradeScaleId: exam.gradeScaleId,
      }),
    );
  }
  const byStudent = new Map<
    string,
    Omit<ResultRow, "total"> & { inputs: Map<string, MarkInput> }
  >();
  for (const m of marks) {
    const row = byStudent.get(m.enrollmentId) ?? {
      enrollmentId: m.enrollmentId,
      fullName: m.fullName,
      admissionNumber: m.admissionNumber,
      groupLabel: m.groupLabel,
      papers: Object.fromEntries(paperIds.map((id) => [id, null])),
      inputs: new Map<string, MarkInput>(),
    };
    const input = { absent: m.absent, marks: m.marks };
    row.inputs.set(m.paperId, input);
    row.papers[m.paperId] = evaluate(input, rules.get(m.paperId)!);
    byStudent.set(m.enrollmentId, row);
  }
  return {
    papers: exam.papers.map((p) => ({
      id: p.id,
      subjectName: p.subjectName,
      maxMarks: p.maxMarks,
    })),
    rows: [...byStudent.values()].map(({ inputs, ...row }) => ({
      ...row,
      total: total(
        exam.papers.map((p) => ({
          mark: inputs.get(p.id) ?? null,
          maxMarks: p.maxMarks,
        })),
      ),
    })),
    states,
  };
}
