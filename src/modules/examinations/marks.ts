import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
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
  canTeachGroup,
  institutionToday,
  listMyTeacherAssignments,
} from "@/modules/staff";
import {
  MarkSheetStateError,
  MarkSheetUnavailableError,
  MarksOverMaximumError,
} from "./errors";
import {
  evaluate,
  toHundredths,
  type Evaluation,
  type PaperRules,
} from "./grading";
import { overseesExams } from "./setup";
import { idSchema, marksValueSchema } from "./validators";

/**
 * Mark sheets and marks entry (Phase 22A.2, ADR-0029).
 *
 * Entering: `exams.enter` AND the person is a SUBJECT teacher of the paper's subject in the sheet's section or batch
 * today (`canTeachGroup` with the subject). Nobody else enters marks, the owner included; after submission marks
 * change only through corrections (22B.1).
 * Reading: the subject teacher, or overseers (`exams.manage`, `exams.approve` or `exams.publish`) in the branch.
 * Every foreign, malformed or out-of-scope id gives the same answer (`MarkSheetUnavailableError` or null).
 */
const sheet = schema.markSheets;
const mk = schema.marks;
const paper = schema.examinationSubjects;
const ex = schema.examinations;
const subj = schema.subjects;
const en = schema.studentEnrollments;
const stu = schema.students;
const pl = schema.enrollmentPlacements;
const eba = schema.enrollmentBatchAssignments;
const sec = schema.schoolSections;
const cls = schema.schoolClasses;
const yr = schema.academicYears;
const bat = schema.coachingBatches;
const course = schema.coachingCourses;
const gs = schema.gradeScales;
const band = schema.gradeScaleBands;

export type SheetGroup = { sectionId: string } | { batchId: string };

export const sheetGroupKey = (group: SheetGroup) =>
  "sectionId" in group
    ? `section:${group.sectionId}`
    : `batch:${group.batchId}`;

export function parseSheetGroupKey(value: string): SheetGroup | null {
  const [kind, id] = value.split(":");
  const parsed = idSchema.safeParse(id);
  if (!parsed.success) return null;
  if (kind === "section") return { sectionId: parsed.data };
  if (kind === "batch") return { batchId: parsed.data };
  return null;
}

/** One student's entry from the form: marks, absent, or neither (left empty, which clears a draft mark). */
export const markEntrySchema = z
  .object({
    enrollmentId: idSchema,
    absent: z.boolean(),
    marks: z
      .preprocess(
        (v) => (typeof v === "string" && v.trim() === "" ? null : v),
        marksValueSchema.nullable(),
      )
      .optional()
      .transform((v) => v ?? null),
  })
  .refine((e) => !(e.absent && e.marks !== null), {
    path: ["marks"],
    message: "A student marked absent has no marks.",
  });
export const markEntriesSchema = z.array(markEntrySchema).max(500);
export type MarkEntry = z.input<typeof markEntrySchema>;

/** Entries from the marks form: `marks:<enrollmentId>` (text) and `absent:<enrollmentId>` (checkbox). */
export function markEntriesFromForm(form: FormData): MarkEntry[] {
  const byId = new Map<string, MarkEntry>();
  for (const [key, value] of form.entries()) {
    if (typeof value !== "string") continue;
    const [kind, id] = [
      key.slice(0, key.indexOf(":")),
      key.slice(key.indexOf(":") + 1),
    ];
    if (kind !== "marks" && kind !== "absent") continue;
    const entry = byId.get(id) ?? { enrollmentId: id, absent: false };
    if (kind === "absent") entry.absent = value === "on" || value === "true";
    else entry.marks = value;
    byId.set(id, entry);
  }
  // A ticked absent box wins over a number left in the box.
  return [...byId.values()].map((e) => (e.absent ? { ...e, marks: null } : e));
}

type PaperContext = {
  paperId: string;
  examinationId: string;
  examName: string;
  examArchived: boolean;
  kind: "school" | "coaching";
  subjectId: string;
  subjectName: string;
  branchProgramId: string;
  branchId: string;
  classId: string | null;
  academicYearId: string | null;
  batchId: string | null;
  maxMarks: string;
  passMarks: string | null;
  gradeScaleId: string;
  passPercent: string;
  gradeScaleIsDemo: boolean;
};

async function loadPaper(
  db: DbExecutor,
  tenantId: string,
  paperId: string,
): Promise<PaperContext | null> {
  const id = idSchema.safeParse(paperId);
  if (!id.success) return null;
  const [row] = await db
    .select({
      paperId: paper.id,
      examinationId: ex.id,
      examName: ex.name,
      archivedAt: ex.archivedAt,
      kind: ex.kind,
      subjectId: paper.subjectId,
      subjectName: subj.name,
      branchProgramId: paper.branchProgramId,
      branchId: paper.branchId,
      classId: ex.classId,
      academicYearId: ex.academicYearId,
      batchId: ex.batchId,
      maxMarks: paper.maxMarks,
      passMarks: paper.passMarks,
      gradeScaleId: ex.gradeScaleId,
      passPercent: gs.passPercent,
      gradeScaleIsDemo: gs.isDemo,
    })
    .from(paper)
    .innerJoin(
      ex,
      and(eq(ex.tenantId, paper.tenantId), eq(ex.id, paper.examinationId)),
    )
    .innerJoin(
      subj,
      and(eq(subj.tenantId, paper.tenantId), eq(subj.id, paper.subjectId)),
    )
    .innerJoin(
      gs,
      and(eq(gs.tenantId, ex.tenantId), eq(gs.id, ex.gradeScaleId)),
    )
    .where(and(eq(paper.tenantId, tenantId), eq(paper.id, id.data)));
  if (!row) return null;
  const { archivedAt, kind, ...rest } = row;
  return {
    ...rest,
    kind: kind as "school" | "coaching",
    examArchived: archivedAt !== null,
  };
}

/** Does the group belong to the paper's examination (a section of its class and year, or its batch)? */
async function groupFitsPaper(
  db: DbExecutor,
  tenantId: string,
  p: PaperContext,
  group: SheetGroup,
): Promise<boolean> {
  if ("batchId" in group)
    return p.kind === "coaching" && p.batchId === group.batchId;
  if (p.kind !== "school") return false;
  const [row] = await db
    .select({ id: sec.id })
    .from(sec)
    .where(
      and(
        eq(sec.tenantId, tenantId),
        eq(sec.id, group.sectionId),
        eq(sec.classId, p.classId!),
        eq(sec.academicYearId, p.academicYearId!),
        isNull(sec.archivedAt),
      ),
    );
  return Boolean(row);
}

/** May this person enter marks for this paper in this group today? */
async function mayEnter(
  db: Database,
  context: AccessContext,
  p: PaperContext,
  group: SheetGroup,
): Promise<boolean> {
  if (!can(context, "exams.enter")) return false;
  return canTeachGroup(db, context, { ...group, subjectId: p.subjectId });
}

export type MyPaper = {
  paperId: string;
  groupKey: string;
  examName: string;
  subjectName: string;
  groupLabel: string;
  maxMarks: string;
  sheetId: string | null;
  status: MarkSheetStatus | null;
};

/**
 * Papers the signed-in person may mark: for each subject-teacher assignment covering today, the open examinations of
 * that group with a paper in that subject. Empty without `exams.enter`.
 */
export async function listMyPapers(
  db: Database,
  context: AccessContext,
): Promise<MyPaper[]> {
  if (!can(context, "exams.enter")) return [];
  const today = await institutionToday(db, context.tenantId);
  const assignments = (
    await listMyTeacherAssignments(db, context, { on: today })
  ).filter(
    (a) => a.kind === "subject_teacher" && a.subjectId && a.startsOn <= today,
  );
  const result: MyPaper[] = [];
  const seen = new Set<string>();
  for (const a of assignments) {
    const group: SheetGroup = a.sectionId
      ? { sectionId: a.sectionId }
      : { batchId: a.batchId! };
    if (
      !(await canTeachGroup(db, context, { ...group, subjectId: a.subjectId! }))
    )
      continue;
    const groupMatch =
      "sectionId" in group
        ? sql`exists (select 1 from ${sec} where ${sec.tenantId} = ${ex.tenantId} and ${sec.id} = ${group.sectionId}
            and ${sec.classId} = ${ex.classId} and ${sec.academicYearId} = ${ex.academicYearId})`
        : eq(ex.batchId, group.batchId);
    const rows = await db
      .select({
        paperId: paper.id,
        examName: ex.name,
        subjectName: subj.name,
        maxMarks: paper.maxMarks,
        sheetId: sheet.id,
        status: sheet.status,
      })
      .from(paper)
      .innerJoin(
        ex,
        and(eq(ex.tenantId, paper.tenantId), eq(ex.id, paper.examinationId)),
      )
      .innerJoin(
        subj,
        and(eq(subj.tenantId, paper.tenantId), eq(subj.id, paper.subjectId)),
      )
      .leftJoin(
        sheet,
        and(
          eq(sheet.tenantId, paper.tenantId),
          eq(sheet.examinationSubjectId, paper.id),
          "sectionId" in group
            ? eq(sheet.sectionId, group.sectionId)
            : eq(sheet.batchId, group.batchId),
        ),
      )
      .where(
        and(
          eq(paper.tenantId, context.tenantId),
          eq(paper.subjectId, a.subjectId!),
          isNull(ex.archivedAt),
          groupMatch,
        ),
      )
      .orderBy(asc(ex.name))
      .limit(200);
    for (const row of rows) {
      const key = `${row.paperId}|${sheetGroupKey(group)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push({
        paperId: row.paperId,
        groupKey: sheetGroupKey(group),
        examName: row.examName,
        subjectName: row.subjectName,
        groupLabel: a.groupLabel,
        maxMarks: row.maxMarks,
        sheetId: row.sheetId,
        status: (row.status as MarkSheetStatus | null) ?? null,
      });
    }
  }
  return result;
}

/**
 * Opens the draft sheet for a paper in a section or batch, or returns the one that exists. Needs `exams.enter` and the
 * subject-teacher assignment; the examination must not be archived.
 */
export async function openMarkSheet(
  db: Database,
  context: AccessContext,
  paperId: string,
  group: SheetGroup,
): Promise<{ id: string; created: boolean }> {
  assertCan(context, "exams.enter");
  const p = await loadPaper(db, context.tenantId, paperId);
  if (!p || p.examArchived) throw new MarkSheetUnavailableError();
  if (!(await groupFitsPaper(db, context.tenantId, p, group)))
    throw new MarkSheetUnavailableError();
  if (!(await mayEnter(db, context, p, group)))
    throw new MarkSheetUnavailableError();
  const find = async () => {
    const [row] = await db
      .select({ id: sheet.id })
      .from(sheet)
      .where(
        and(
          eq(sheet.tenantId, context.tenantId),
          eq(sheet.examinationSubjectId, p.paperId),
          "sectionId" in group
            ? eq(sheet.sectionId, group.sectionId)
            : eq(sheet.batchId, group.batchId),
        ),
      );
    return row?.id ?? null;
  };
  const existing = await find();
  if (existing) return { id: existing, created: false };
  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(sheet)
      .values({
        tenantId: context.tenantId,
        examinationSubjectId: p.paperId,
        branchProgramId: p.branchProgramId,
        branchId: p.branchId,
        sectionId: "sectionId" in group ? group.sectionId : null,
        batchId: "batchId" in group ? group.batchId : null,
        createdByUserId: context.userId,
      })
      .onConflictDoNothing()
      .returning({ id: sheet.id });
    if (!created) {
      const raced = await find();
      if (!raced) throw new MarkSheetUnavailableError();
      return { id: raced, created: false };
    }
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "mark_sheet.opened",
      resourceType: "mark_sheet",
      resourceId: created.id,
      newValues: { paperId: p.paperId, ...group },
      requestId: context.requestId ?? null,
    });
    return { id: created.id, created: true };
  });
}

export type SheetRowData = {
  id: string;
  tenantId: string;
  examinationSubjectId: string;
  branchProgramId: string;
  branchId: string;
  sectionId: string | null;
  batchId: string | null;
  status: MarkSheetStatus;
  submittedByUserId: string | null;
  submittedAt: Date | null;
  approvedByUserId: string | null;
  approvedAt: Date | null;
  publishedByUserId: string | null;
  publishedAt: Date | null;
};

export async function findSheet(
  db: DbExecutor,
  tenantId: string,
  sheetId: string,
  lock?: "update" | "share",
): Promise<SheetRowData | null> {
  const id = idSchema.safeParse(sheetId);
  if (!id.success) return null;
  const query = db
    .select({
      id: sheet.id,
      tenantId: sheet.tenantId,
      examinationSubjectId: sheet.examinationSubjectId,
      branchProgramId: sheet.branchProgramId,
      branchId: sheet.branchId,
      sectionId: sheet.sectionId,
      batchId: sheet.batchId,
      status: sheet.status,
      submittedByUserId: sheet.submittedByUserId,
      submittedAt: sheet.submittedAt,
      approvedByUserId: sheet.approvedByUserId,
      approvedAt: sheet.approvedAt,
      publishedByUserId: sheet.publishedByUserId,
      publishedAt: sheet.publishedAt,
    })
    .from(sheet)
    .where(and(eq(sheet.tenantId, tenantId), eq(sheet.id, id.data)));
  const [row] = lock ? await query.for(lock) : await query;
  return row ? { ...row, status: row.status as MarkSheetStatus } : null;
}

export const sheetGroupOf = (row: {
  sectionId: string | null;
  batchId: string | null;
}): SheetGroup =>
  row.sectionId ? { sectionId: row.sectionId } : { batchId: row.batchId! };

export type SheetRosterEntry = {
  enrollmentId: string;
  studentId: string;
  fullName: string;
  admissionNumber: string | null;
};

/**
 * Who belongs on the sheet: active enrollments currently placed in the section (or assigned to the batch), plus anyone
 * already marked on it (a student who moved keeps the mark). No permission check.
 */
export async function sheetRoster(
  db: DbExecutor,
  tenantId: string,
  s: { id: string; sectionId: string | null; batchId: string | null },
): Promise<SheetRosterEntry[]> {
  const current = s.sectionId
    ? sql`exists (select 1 from ${pl} where ${pl.tenantId} = ${en.tenantId} and ${pl.enrollmentId} = ${en.id}
        and ${pl.sectionId} = ${s.sectionId} and ${pl.endedAt} is null)`
    : sql`exists (select 1 from ${eba} where ${eba.tenantId} = ${en.tenantId} and ${eba.enrollmentId} = ${en.id}
        and ${eba.batchId} = ${s.batchId} and ${eba.endedAt} is null)`;
  const marked = sql`exists (select 1 from ${mk} where ${mk.tenantId} = ${en.tenantId}
    and ${mk.enrollmentId} = ${en.id} and ${mk.markSheetId} = ${s.id})`;
  return db
    .select({
      enrollmentId: en.id,
      studentId: stu.id,
      fullName: stu.fullName,
      admissionNumber: stu.admissionNumber,
    })
    .from(en)
    .innerJoin(
      stu,
      and(eq(stu.tenantId, en.tenantId), eq(stu.id, en.studentId)),
    )
    .where(
      and(
        eq(en.tenantId, tenantId),
        or(and(eq(en.status, "active"), current), marked),
      ),
    )
    .orderBy(asc(stu.fullName), asc(en.id))
    .limit(500);
}

async function groupLabel(
  db: DbExecutor,
  tenantId: string,
  group: SheetGroup,
): Promise<string> {
  if ("sectionId" in group) {
    const [row] = await db
      .select({ c: cls.name, s: sec.name, y: yr.name })
      .from(sec)
      .innerJoin(
        cls,
        and(eq(cls.tenantId, sec.tenantId), eq(cls.id, sec.classId)),
      )
      .innerJoin(
        yr,
        and(eq(yr.tenantId, sec.tenantId), eq(yr.id, sec.academicYearId)),
      )
      .where(and(eq(sec.tenantId, tenantId), eq(sec.id, group.sectionId)));
    return row ? `${row.c} ${row.s} (${row.y})` : "";
  }
  const [row] = await db
    .select({ c: course.name, b: bat.name })
    .from(bat)
    .innerJoin(
      course,
      and(eq(course.tenantId, bat.tenantId), eq(course.id, bat.courseId)),
    )
    .where(and(eq(bat.tenantId, tenantId), eq(bat.id, group.batchId)));
  return row ? `${row.c} – ${row.b}` : "";
}

export async function paperRules(
  db: DbExecutor,
  tenantId: string,
  p: Pick<
    PaperContext,
    "maxMarks" | "passMarks" | "passPercent" | "gradeScaleId"
  >,
): Promise<PaperRules> {
  const bands = await db
    .select({ minPercent: band.minPercent, grade: band.grade })
    .from(band)
    .where(and(eq(band.tenantId, tenantId), eq(band.scaleId, p.gradeScaleId)));
  return {
    maxMarks: p.maxMarks,
    passMarks: p.passMarks,
    passPercent: p.passPercent,
    bands,
  };
}

export type MarkSheetLine = SheetRosterEntry & {
  markId: string | null;
  absent: boolean;
  marks: string | null;
  evaluation: Evaluation;
};

export type MarkSheetView = {
  id: string;
  paperId: string;
  examinationId: string;
  examName: string;
  subjectName: string;
  groupKey: string;
  groupLabel: string;
  branchId: string;
  maxMarks: string;
  passMarks: string | null;
  passPercent: string;
  gradeScaleIsDemo: boolean;
  status: MarkSheetStatus;
  submittedByUserId: string | null;
  submittedAt: Date | null;
  approvedByUserId: string | null;
  approvedAt: Date | null;
  publishedByUserId: string | null;
  publishedAt: Date | null;
  /** A draft, and the person is the subject teacher with `exams.enter`. */
  canEnter: boolean;
  /** The person teaches this subject to this group (whatever the state). */
  teaches: boolean;
  /** Oversight staff in the branch. */
  oversees: boolean;
  lines: MarkSheetLine[];
  entered: number;
};

/** Who may read a sheet: its subject teacher, or overseers in its branch. Null for everyone and everything else. */
export async function readableSheet(
  db: Database,
  context: AccessContext,
  sheetId: string,
): Promise<{
  s: SheetRowData;
  p: PaperContext;
  teaches: boolean;
  oversees: boolean;
} | null> {
  if (!can(context, "exams.read")) return null;
  const s = await findSheet(db, context.tenantId, sheetId);
  if (!s) return null;
  const p = await loadPaper(db, context.tenantId, s.examinationSubjectId);
  if (!p) return null;
  const teaches = await mayEnter(db, context, p, sheetGroupOf(s));
  const oversees =
    overseesExams(context) && canAccessBranch(context, s.branchId);
  if (!teaches && !oversees) return null;
  return { s, p, teaches, oversees };
}

/** The sheet with its roster, marks and calculated results, or null when the person may not see it. */
export async function getMarkSheet(
  db: Database,
  context: AccessContext,
  sheetId: string,
): Promise<MarkSheetView | null> {
  const found = await readableSheet(db, context, sheetId);
  if (!found) return null;
  const { s, p, teaches, oversees } = found;
  const roster = await sheetRoster(db, context.tenantId, s);
  const saved = await db
    .select({
      id: mk.id,
      enrollmentId: mk.enrollmentId,
      absent: mk.absent,
      marks: mk.marksObtained,
    })
    .from(mk)
    .where(and(eq(mk.tenantId, context.tenantId), eq(mk.markSheetId, s.id)));
  const byEnrollment = new Map(saved.map((m) => [m.enrollmentId, m]));
  const rules = await paperRules(db, context.tenantId, p);
  const lines = roster.map((entry) => {
    const m = byEnrollment.get(entry.enrollmentId);
    return {
      ...entry,
      markId: m?.id ?? null,
      absent: m?.absent ?? false,
      marks: m?.marks ?? null,
      evaluation: evaluate(
        m ? { absent: m.absent, marks: m.marks } : null,
        rules,
      ),
    };
  });
  const group = sheetGroupOf(s);
  return {
    id: s.id,
    paperId: p.paperId,
    examinationId: p.examinationId,
    examName: p.examName,
    subjectName: p.subjectName,
    groupKey: sheetGroupKey(group),
    groupLabel: await groupLabel(db, context.tenantId, group),
    branchId: s.branchId,
    maxMarks: p.maxMarks,
    passMarks: p.passMarks,
    passPercent: p.passPercent,
    gradeScaleIsDemo: p.gradeScaleIsDemo,
    status: s.status,
    submittedByUserId: s.submittedByUserId,
    submittedAt: s.submittedAt,
    approvedByUserId: s.approvedByUserId,
    approvedAt: s.approvedAt,
    publishedByUserId: s.publishedByUserId,
    publishedAt: s.publishedAt,
    canEnter: s.status === "draft" && teaches && !p.examArchived,
    teaches,
    oversees,
    lines,
    entered: lines.filter((l) => l.evaluation.state !== "not_entered").length,
  };
}

/**
 * Writes entries into a DRAFT sheet the person teaches. Locks the sheet first, so a submit cannot slip in between.
 * Every enrollment must be on the roster. An empty entry clears the student's draft mark.
 */
export async function writeDraftMarks(
  tx: DbExecutor,
  db: Database,
  context: AccessContext,
  sheetId: string,
  entries: z.output<typeof markEntriesSchema>,
): Promise<{ s: SheetRowData; p: PaperContext; roster: SheetRosterEntry[] }> {
  const s = await findSheet(tx, context.tenantId, sheetId, "update");
  if (!s) throw new MarkSheetUnavailableError();
  const p = await loadPaper(tx, context.tenantId, s.examinationSubjectId);
  if (!p || p.examArchived) throw new MarkSheetUnavailableError();
  if (!(await mayEnter(db, context, p, sheetGroupOf(s))))
    throw new MarkSheetUnavailableError();
  if (s.status !== "draft")
    throw new MarkSheetStateError(
      "These marks are submitted. A change now needs a correction with a reason.",
    );
  const roster = await sheetRoster(tx, context.tenantId, s);
  const onRoster = new Set(roster.map((r) => r.enrollmentId));
  const unique = new Map(entries.map((e) => [e.enrollmentId, e]));
  const max = toHundredths(p.maxMarks);
  for (const e of unique.values()) {
    if (!onRoster.has(e.enrollmentId)) throw new MarkSheetUnavailableError();
    if (e.marks !== null && toHundredths(e.marks) > max)
      throw new MarksOverMaximumError(String(Number(p.maxMarks)));
  }
  // A student who moved section may already have this paper's mark on the other section's sheet: never touch it here.
  const elsewhere =
    unique.size === 0
      ? []
      : await tx
          .select({ id: mk.id })
          .from(mk)
          .where(
            and(
              eq(mk.tenantId, context.tenantId),
              eq(mk.examinationSubjectId, s.examinationSubjectId),
              sql`${mk.markSheetId} <> ${s.id}`,
              inArray(mk.enrollmentId, [...unique.keys()]),
            ),
          )
          .limit(1);
  if (elsewhere.length > 0)
    throw new MarkSheetStateError(
      "A student here already has marks for this paper on another class's or batch's sheet.",
    );
  const toClear = [...unique.values()]
    .filter((e) => !e.absent && e.marks === null)
    .map((e) => e.enrollmentId);
  const toWrite = [...unique.values()].filter(
    (e) => e.absent || e.marks !== null,
  );
  if (toClear.length > 0) {
    await tx
      .delete(mk)
      .where(
        and(
          eq(mk.tenantId, context.tenantId),
          eq(mk.markSheetId, s.id),
          inArray(mk.enrollmentId, toClear),
        ),
      );
  }
  if (toWrite.length > 0) {
    await tx
      .insert(mk)
      .values(
        toWrite.map((e) => ({
          tenantId: context.tenantId,
          markSheetId: s.id,
          examinationSubjectId: s.examinationSubjectId,
          enrollmentId: e.enrollmentId,
          branchProgramId: s.branchProgramId,
          branchId: s.branchId,
          absent: e.absent,
          marksObtained: e.absent ? null : e.marks,
          enteredByUserId: context.userId,
        })),
      )
      .onConflictDoUpdate({
        target: [mk.tenantId, mk.examinationSubjectId, mk.enrollmentId],
        set: {
          absent: sql`excluded.absent`,
          marksObtained: sql`excluded.marks_obtained`,
          enteredByUserId: sql`excluded.entered_by_user_id`,
        },
        setWhere: sql`(${mk.absent}, ${mk.marksObtained}) is distinct from (excluded.absent, excluded.marks_obtained)`,
      });
  }
  return { s, p, roster };
}

/** Saves marks on a draft sheet without submitting. Needs `exams.enter` and the subject-teacher assignment. */
export async function saveDraftMarks(
  db: Database,
  context: AccessContext,
  sheetId: string,
  entries: MarkEntry[],
): Promise<{ saved: number }> {
  assertCan(context, "exams.enter");
  const data = markEntriesSchema.parse(entries);
  return db.transaction(async (tx) => {
    const { s } = await writeDraftMarks(tx, db, context, sheetId, data);
    const count = new Set(data.map((e) => e.enrollmentId)).size;
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "marks.saved",
      resourceType: "mark_sheet",
      resourceId: s.id,
      newValues: { entries: count },
      requestId: context.requestId ?? null,
    });
    return { saved: count };
  });
}

export type PaperSheetSummary = {
  id: string;
  groupLabel: string;
  status: MarkSheetStatus;
  entered: number;
};

/** The sheets of one paper, for oversight staff in its branch (the examination page). */
export async function listPaperSheets(
  db: Database,
  context: AccessContext,
  paperIds: string[],
): Promise<Map<string, PaperSheetSummary[]>> {
  const result = new Map<string, PaperSheetSummary[]>();
  if (!overseesExams(context) || paperIds.length === 0) return result;
  const rows = await db
    .select({
      id: sheet.id,
      paperId: sheet.examinationSubjectId,
      branchId: sheet.branchId,
      status: sheet.status,
      label: sql<string>`coalesce(${cls.name} || ' ' || ${sec.name}, ${course.name} || ' – ' || ${bat.name})`,
      entered: sql<number>`(select count(*)::int from ${mk} where ${mk.tenantId} = ${sheet.tenantId} and ${mk.markSheetId} = ${sheet.id})`,
    })
    .from(sheet)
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
        inArray(sheet.examinationSubjectId, paperIds),
      ),
    )
    .orderBy(asc(sheet.createdAt));
  for (const row of rows) {
    if (!canAccessBranch(context, row.branchId)) continue;
    const list = result.get(row.paperId) ?? [];
    list.push({
      id: row.id,
      groupLabel: row.label,
      status: row.status as MarkSheetStatus,
      entered: row.entered,
    });
    result.set(row.paperId, list);
  }
  return result;
}

export { loadPaper, mayEnter, type PaperContext };
