import { compareClassNames } from "@/lib/text";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type {
  ExaminationCategory,
  PublishedPaper,
  PublishedSubject,
  ResultPublicationStatus,
} from "@/lib/db/schema";
import { alias } from "drizzle-orm/pg-core";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  assertCan,
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { ExaminationNotFoundError, MarkSheetStateError } from "./errors";
import {
  evaluate,
  fromHundredths,
  gradeFor,
  percentHundredths,
  toHundredths,
  type Band,
  type MarkInput,
} from "./grading";
import {
  parseSheetGroupKey,
  sheetGroupKey,
  sheetRoster,
  type SheetGroup,
} from "./marks";
import {
  cancelUnsentForPublication,
  runAutomaticDistribution,
} from "./distribution";
import { getExamination } from "./setup";
import { idSchema } from "./validators";

/**
 * Result publications (Phase 40, ADR-0048). A publication is one VERSION of one examination's results for one section
 * (school) or batch (coaching): a snapshot of every student's marks, computed when it was published and never changed.
 * Parents read only the current version; staff screens keep every version.
 *
 * - Version 1 is created when the last mark sheet of the group is published (`publishMarkSheet`), or by "Release
 *   results" for a group whose sheets are all published but has none (sheets published before Phase 40).
 * - A correction after publication changes the marks only; parents see it once a member with `exams.publish`
 *   publishes a corrected version (with a reason). The earlier version becomes `superseded`.
 * - Withdrawing (`exams.publish`, with a reason) hides the current version from parents.
 *
 * The database refuses a publication while any sheet of the group is not published, and any change to a version
 * except its status moving forward (migration 0055).
 */
const ex = schema.examinations;
const paper = schema.examinationSubjects;
const sheet = schema.markSheets;
const mk = schema.marks;
const pub = schema.resultPublications;
const ps = schema.resultPublicationStudents;
const band = schema.gradeScaleBands;
const gs = schema.gradeScales;

export class ResultPublicationError extends Error {
  constructor(
    readonly reason:
      | "not_ready"
      | "already_published"
      | "nothing_current"
      | "unchanged"
      | "not_current",
  ) {
    super(
      {
        not_ready:
          "Every subject's marks for this class or batch must be published first.",
        already_published: "These results are already released.",
        nothing_current: "There is no released result to correct.",
        unchanged:
          "The marks are the same as the released result: there is nothing to correct.",
        not_current: "Only the current version can be withdrawn.",
      }[reason],
    );
    this.name = "ResultPublicationError";
  }
}

const reasonSchema = z
  .string()
  .trim()
  .min(3, "Give a reason of at least 3 characters.")
  .max(300, "Keep the reason to 300 characters.");

type ExamRow = {
  id: string;
  tenantId: string;
  branchProgramId: string;
  branchId: string;
  category: ExaminationCategory;
  gradeScaleId: string;
  name: string;
};

async function examRow(
  db: DbExecutor,
  tenantId: string,
  examinationId: string,
): Promise<ExamRow | null> {
  const id = idSchema.safeParse(examinationId);
  if (!id.success) return null;
  const [row] = await db
    .select({
      id: ex.id,
      tenantId: ex.tenantId,
      branchProgramId: ex.branchProgramId,
      branchId: ex.branchId,
      category: ex.category,
      gradeScaleId: ex.gradeScaleId,
      name: ex.name,
    })
    .from(ex)
    .where(and(eq(ex.tenantId, tenantId), eq(ex.id, id.data)));
  return row ? { ...row, category: row.category as ExaminationCategory } : null;
}

const groupWhere = (group: SheetGroup) =>
  "sectionId" in group
    ? eq(sheet.sectionId, group.sectionId)
    : eq(sheet.batchId, group.batchId);
const pubGroupWhere = (group: SheetGroup) =>
  "sectionId" in group
    ? eq(pub.sectionId, group.sectionId)
    : eq(pub.batchId, group.batchId);

/** The mark sheets of one group of an examination, with their states. */
async function groupSheets(
  db: DbExecutor,
  tenantId: string,
  examinationId: string,
  group: SheetGroup,
) {
  return db
    .select({
      id: sheet.id,
      status: sheet.status,
      paperId: sheet.examinationSubjectId,
    })
    .from(sheet)
    .innerJoin(
      paper,
      and(
        eq(paper.tenantId, sheet.tenantId),
        eq(paper.id, sheet.examinationSubjectId),
      ),
    )
    .where(
      and(
        eq(sheet.tenantId, tenantId),
        eq(paper.examinationId, examinationId),
        groupWhere(group),
      ),
    );
}

export type StudentSnapshot = {
  enrollmentId: string;
  studentId: string;
  subjects: PublishedSubject[];
  complete: boolean;
  totalObtained: string | null;
  totalMax: string | null;
  percent: string | null;
  grade: string | null;
  passed: boolean | null;
  rank: number | null;
};

export type Snapshot = {
  papers: PublishedPaper[];
  passPercent: string;
  students: StudentSnapshot[];
};

/**
 * Computes the results of a group from its marks as they are now: every student on the roster of any of its sheets,
 * every paper of the examination. A missing mark is null, never zero; a student with one is `complete: false` and has
 * no total, grade or rank. Pure arithmetic in `grading.ts`; ranks are standard competition ranks (1, 2, 2, 4) by
 * percentage among complete students.
 */
export async function computeSnapshot(
  db: DbExecutor,
  tenantId: string,
  exam: Pick<ExamRow, "id" | "gradeScaleId">,
  group: SheetGroup,
): Promise<Snapshot> {
  const papers = await db
    .select({
      paperId: paper.id,
      subjectId: paper.subjectId,
      subjectName: schema.subjects.name,
      maxMarks: paper.maxMarks,
      passMarks: paper.passMarks,
    })
    .from(paper)
    .innerJoin(
      schema.subjects,
      and(
        eq(schema.subjects.tenantId, paper.tenantId),
        eq(schema.subjects.id, paper.subjectId),
      ),
    )
    .where(and(eq(paper.tenantId, tenantId), eq(paper.examinationId, exam.id)))
    .orderBy(asc(schema.subjects.sortOrder), asc(schema.subjects.name));
  const [scale] = await db
    .select({ passPercent: gs.passPercent })
    .from(gs)
    .where(and(eq(gs.tenantId, tenantId), eq(gs.id, exam.gradeScaleId)));
  const bands: Band[] = await db
    .select({ minPercent: band.minPercent, grade: band.grade })
    .from(band)
    .where(
      and(eq(band.tenantId, tenantId), eq(band.scaleId, exam.gradeScaleId)),
    );
  const passPercent = scale?.passPercent ?? "33";
  const sheets = await groupSheets(db, tenantId, exam.id, group);
  const students = new Map<string, { studentId: string }>();
  for (const s of sheets) {
    const roster = await sheetRoster(db, tenantId, {
      id: s.id,
      sectionId: "sectionId" in group ? group.sectionId : null,
      batchId: "batchId" in group ? group.batchId : null,
    });
    for (const r of roster)
      students.set(r.enrollmentId, { studentId: r.studentId });
  }
  const marks = sheets.length
    ? await db
        .select({
          paperId: mk.examinationSubjectId,
          enrollmentId: mk.enrollmentId,
          absent: mk.absent,
          marks: mk.marksObtained,
        })
        .from(mk)
        .where(
          and(
            eq(mk.tenantId, tenantId),
            inArray(
              mk.markSheetId,
              sheets.map((s) => s.id),
            ),
          ),
        )
    : [];
  const byStudent = new Map<string, Map<string, MarkInput>>();
  for (const m of marks) {
    if (!students.has(m.enrollmentId)) continue;
    const map = byStudent.get(m.enrollmentId) ?? new Map<string, MarkInput>();
    map.set(m.paperId, { absent: m.absent, marks: m.marks });
    byStudent.set(m.enrollmentId, map);
  }
  const result: StudentSnapshot[] = [];
  for (const [enrollmentId, { studentId }] of students) {
    const inputs = byStudent.get(enrollmentId) ?? new Map<string, MarkInput>();
    let complete = papers.length > 0;
    let obtained = 0;
    let maximum = 0;
    let allPassed = true;
    const subjects: PublishedSubject[] = papers.map((p) => {
      const input = inputs.get(p.paperId) ?? null;
      const e = evaluate(input, {
        maxMarks: p.maxMarks,
        passMarks: p.passMarks,
        passPercent,
        bands,
      });
      if (e.state === "not_entered") {
        complete = false;
        return {
          paperId: p.paperId,
          absent: false,
          marks: null,
          grade: null,
          passed: null,
        };
      }
      maximum += toHundredths(p.maxMarks);
      if (e.state === "absent") {
        allPassed = false;
        return {
          paperId: p.paperId,
          absent: true,
          marks: null,
          grade: e.grade,
          passed: false,
        };
      }
      obtained += toHundredths(e.marks);
      allPassed &&= e.passed;
      return {
        paperId: p.paperId,
        absent: false,
        marks: e.marks,
        grade: e.grade,
        passed: e.passed,
      };
    });
    const percent =
      complete && maximum > 0 ? percentHundredths(obtained, maximum) : null;
    result.push({
      enrollmentId,
      studentId,
      subjects,
      complete,
      totalObtained: complete ? fromHundredths(obtained) : null,
      totalMax: complete ? fromHundredths(maximum) : null,
      percent: percent === null ? null : fromHundredths(percent),
      grade:
        percent === null || bands.length === 0
          ? null
          : gradeFor(percent, bands),
      passed: complete ? allPassed : null,
      rank: null,
    });
  }
  // Standard competition ranks by percentage among complete students.
  const ranked = result
    .filter((r) => r.percent !== null)
    .sort((a, b) => toHundredths(b.percent!) - toHundredths(a.percent!));
  ranked.forEach((r, i) => {
    const prev = ranked[i - 1];
    r.rank = prev && prev.percent === r.percent ? prev.rank : i + 1;
  });
  result.sort((a, b) => a.enrollmentId.localeCompare(b.enrollmentId));
  return {
    papers: papers.map((p) => ({ ...p, passMarks: p.passMarks ?? null })),
    passPercent,
    students: result,
  };
}

/** Do two snapshots show parents anything different? */
export function snapshotsDiffer(
  a: Pick<Snapshot, "students">,
  b: Pick<Snapshot, "students">,
): boolean {
  const key = (s: StudentSnapshot) =>
    JSON.stringify([
      s.enrollmentId,
      s.subjects.map((x) => [x.paperId, x.absent, x.marks]),
    ]);
  const left = a.students.map(key).sort();
  const right = b.students.map(key).sort();
  return JSON.stringify(left) !== JSON.stringify(right);
}

/** Should parents be messaged automatically when this examination's results are published? Most specific rule wins. */
export async function autoNotifyFor(
  db: DbExecutor,
  tenantId: string,
  exam: { branchProgramId: string; category: string },
): Promise<boolean> {
  const [bp] = await db
    .select({ programId: schema.branchPrograms.programId })
    .from(schema.branchPrograms)
    .where(
      and(
        eq(schema.branchPrograms.tenantId, tenantId),
        eq(schema.branchPrograms.id, exam.branchProgramId),
      ),
    );
  const rules = await db
    .select({
      programId: schema.resultNotifyRules.programId,
      category: schema.resultNotifyRules.category,
      autoNotify: schema.resultNotifyRules.autoNotify,
    })
    .from(schema.resultNotifyRules)
    .where(eq(schema.resultNotifyRules.tenantId, tenantId));
  const programId = bp?.programId ?? null;
  const pick = (p: string | null, c: string | null) =>
    rules.find((r) => r.programId === p && r.category === c);
  const rule =
    (programId && pick(programId, exam.category)) ||
    (programId && pick(programId, null)) ||
    pick(null, exam.category);
  if (rule) return rule.autoNotify;
  const [settings] = await db
    .select({ auto: schema.resultSettings.autoNotifyGuardians })
    .from(schema.resultSettings)
    .where(eq(schema.resultSettings.tenantId, tenantId));
  return settings?.auto ?? false;
}

async function insertVersion(
  tx: DbExecutor,
  input: {
    tenantId: string;
    userId: string;
    exam: ExamRow;
    group: SheetGroup;
    version: number;
    reason: string | null;
    snapshot: Snapshot;
    auto: boolean;
  },
): Promise<string> {
  const [row] = await tx
    .insert(pub)
    .values({
      tenantId: input.tenantId,
      examinationId: input.exam.id,
      branchProgramId: input.exam.branchProgramId,
      branchId: input.exam.branchId,
      sectionId: "sectionId" in input.group ? input.group.sectionId : null,
      batchId: "batchId" in input.group ? input.group.batchId : null,
      version: input.version,
      status: input.version === 1 ? "published" : "corrected",
      papers: input.snapshot.papers,
      passPercent: input.snapshot.passPercent,
      studentCount: input.snapshot.students.length,
      reason: input.reason,
      publishedByUserId: input.userId,
      autoDistribution: input.auto ? "pending" : "off",
    })
    .returning({ id: pub.id });
  if (input.snapshot.students.length > 0)
    await tx.insert(ps).values(
      input.snapshot.students.map((s) => ({
        tenantId: input.tenantId,
        publicationId: row!.id,
        enrollmentId: s.enrollmentId,
        studentId: s.studentId,
        subjects: s.subjects,
        complete: s.complete,
        totalObtained: s.totalObtained,
        totalMax: s.totalMax,
        percent: s.percent,
        grade: s.grade,
        passed: s.passed,
        rank: s.rank,
      })),
    );
  return row!.id;
}

async function latestVersion(
  tx: DbExecutor,
  tenantId: string,
  examinationId: string,
  group: SheetGroup,
) {
  const [row] = await tx
    .select({
      id: pub.id,
      version: pub.version,
      status: pub.status,
    })
    .from(pub)
    .where(
      and(
        eq(pub.tenantId, tenantId),
        eq(pub.examinationId, examinationId),
        pubGroupWhere(group),
      ),
    )
    .orderBy(desc(pub.version))
    .limit(1)
    .for("update");
  return row
    ? { ...row, status: row.status as ResultPublicationStatus }
    : undefined;
}

const lockGroup = (
  tx: DbExecutor,
  tenantId: string,
  examinationId: string,
  group: SheetGroup,
) =>
  // Serialises publishing for one group, so two clicks never create two versions.
  tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`results:${tenantId}:${examinationId}:${sheetGroupKey(group)}`}))`,
  );

export type ReleaseOutcome = {
  publicationId: string;
  version: number;
  /** Automatic parent notification was requested (the jobs are created after the transaction commits). */
  autoNotify: boolean;
};

/**
 * Creates version 1 for a group whose sheets are all published, inside the caller's transaction. Returns null when a
 * sheet is not published yet, or a version already exists. No permission check: callers check `exams.publish`.
 */
export async function releaseIfReady(
  tx: DbExecutor,
  input: { tenantId: string; userId: string; examinationId: string },
  group: SheetGroup,
): Promise<ReleaseOutcome | null> {
  const exam = await examRow(tx, input.tenantId, input.examinationId);
  if (!exam) return null;
  await lockGroup(tx, input.tenantId, exam.id, group);
  const sheets = await groupSheets(tx, input.tenantId, exam.id, group);
  if (sheets.length === 0 || sheets.some((s) => s.status !== "published"))
    return null;
  if (await latestVersion(tx, input.tenantId, exam.id, group)) return null;
  const snapshot = await computeSnapshot(tx, input.tenantId, exam, group);
  const auto = await autoNotifyFor(tx, input.tenantId, exam);
  const publicationId = await insertVersion(tx, {
    tenantId: input.tenantId,
    userId: input.userId,
    exam,
    group,
    version: 1,
    reason: null,
    snapshot,
    auto,
  });
  await writeAuditLog(tx, {
    tenantId: input.tenantId,
    actorUserId: input.userId,
    source: "app",
    action: "results.published",
    resourceType: "result_publication",
    resourceId: publicationId,
    newValues: {
      examinationId: exam.id,
      group: sheetGroupKey(group),
      version: 1,
      students: snapshot.students.length,
      autoNotify: auto,
    },
  });
  return { publicationId, version: 1, autoNotify: auto };
}

/** Loads the examination for a publishing action: `exams.publish` in its branch, else not found. */
async function examForPublishing(
  db: DbExecutor,
  context: AccessContext,
  examinationId: string,
): Promise<ExamRow> {
  assertCan(context, "exams.publish");
  const exam = await examRow(db, context.tenantId, examinationId);
  if (!exam || !canAccessBranch(context, exam.branchId))
    throw new ExaminationNotFoundError();
  return exam;
}

function parseGroup(groupKey: string): SheetGroup {
  const group = parseSheetGroupKey(groupKey);
  if (!group) throw new ExaminationNotFoundError();
  return group;
}

/** "Release results" for a group whose sheets are all published but which has no version yet. */
export async function releaseResults(
  db: Database,
  context: AccessContext,
  examinationId: string,
  groupKey: string,
): Promise<ReleaseOutcome> {
  const exam = await examForPublishing(db, context, examinationId);
  const group = parseGroup(groupKey);
  const outcome = await db.transaction(async (tx) => {
    const sheets = await groupSheets(tx, context.tenantId, exam.id, group);
    if (sheets.length === 0 || sheets.some((s) => s.status !== "published"))
      throw new ResultPublicationError("not_ready");
    const released = await releaseIfReady(
      tx,
      { ...context, examinationId: exam.id },
      group,
    );
    if (!released) throw new ResultPublicationError("already_published");
    return released;
  });
  await afterPublish(db, outcome);
  return outcome;
}

/**
 * Publishes a corrected version from the marks as they are now (after corrections), with a reason. The current
 * version becomes `superseded`; after a withdrawal this re-releases the results. Needs `exams.publish`.
 */
export async function publishCorrectedResult(
  db: Database,
  context: AccessContext,
  input: { examinationId: string; groupKey: string; reason: string },
): Promise<ReleaseOutcome> {
  const exam = await examForPublishing(db, context, input.examinationId);
  const group = parseGroup(input.groupKey);
  const reason = reasonSchema.parse(input.reason);
  const outcome = await db.transaction(async (tx) => {
    await lockGroup(tx, context.tenantId, exam.id, group);
    const latest = await latestVersion(tx, context.tenantId, exam.id, group);
    if (!latest) throw new ResultPublicationError("nothing_current");
    const sheets = await groupSheets(tx, context.tenantId, exam.id, group);
    if (sheets.some((s) => s.status !== "published"))
      throw new ResultPublicationError("not_ready");
    const snapshot = await computeSnapshot(tx, context.tenantId, exam, group);
    const current =
      latest.status === "published" || latest.status === "corrected";
    if (current) {
      const before = await loadStudents(tx, context.tenantId, latest.id);
      if (!snapshotsDiffer(snapshot, { students: before }))
        throw new ResultPublicationError("unchanged");
      await tx
        .update(pub)
        .set({ status: "superseded", supersededAt: sql`now()` })
        .where(and(eq(pub.tenantId, context.tenantId), eq(pub.id, latest.id)));
    }
    const auto = await autoNotifyFor(tx, context.tenantId, exam);
    const version = latest.version + 1;
    const publicationId = await insertVersion(tx, {
      tenantId: context.tenantId,
      userId: context.userId,
      exam,
      group,
      version,
      reason,
      snapshot,
      auto,
    });
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "results.corrected",
      resourceType: "result_publication",
      resourceId: publicationId,
      previousValues: { publicationId: latest.id, version: latest.version },
      newValues: {
        examinationId: exam.id,
        group: sheetGroupKey(group),
        version,
        reason,
        autoNotify: auto,
      },
      requestId: context.requestId ?? null,
    });
    return { publicationId, version, autoNotify: auto };
  });
  await afterPublish(db, outcome);
  return outcome;
}

/** Hides the current version from parents, with a reason. Unsent result messages about it are cancelled. */
export async function withdrawResult(
  db: Database,
  context: AccessContext,
  input: { publicationId: string; reason: string },
): Promise<void> {
  assertCan(context, "exams.publish");
  const reason = reasonSchema.parse(input.reason);
  const id = idSchema.safeParse(input.publicationId);
  if (!id.success) throw new ExaminationNotFoundError();
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: pub.id,
        status: pub.status,
        branchId: pub.branchId,
        examinationId: pub.examinationId,
        version: pub.version,
      })
      .from(pub)
      .where(and(eq(pub.tenantId, context.tenantId), eq(pub.id, id.data)))
      .for("update");
    if (!row || !canAccessBranch(context, row.branchId))
      throw new ExaminationNotFoundError();
    if (row.status !== "published" && row.status !== "corrected")
      throw new ResultPublicationError("not_current");
    await tx
      .update(pub)
      .set({
        status: "withdrawn",
        withdrawnAt: sql`now()`,
        withdrawnByUserId: context.userId,
        withdrawReason: reason,
        autoDistribution: sql`case when ${pub.autoDistribution} = 'pending' then 'off' else ${pub.autoDistribution} end`,
      })
      .where(and(eq(pub.tenantId, context.tenantId), eq(pub.id, row.id)));
    const cancelled = await cancelUnsentForPublication(
      tx,
      context.tenantId,
      row.id,
    );
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "results.withdrawn",
      resourceType: "result_publication",
      resourceId: row.id,
      newValues: {
        examinationId: row.examinationId,
        version: row.version,
        reason,
        messagesCancelled: cancelled,
      },
      requestId: context.requestId ?? null,
    });
  });
}

/**
 * After a publish transaction COMMITTED: creates the automatic distribution's jobs. A failure here is logged and left
 * `pending` for the job runner's sweep; it never undoes the publication.
 */
export async function afterPublish(
  db: Database,
  outcome: Pick<ReleaseOutcome, "publicationId" | "autoNotify"> | null,
): Promise<void> {
  if (!outcome?.autoNotify) return;
  try {
    await runAutomaticDistribution(db, outcome.publicationId);
  } catch (error) {
    console.error("[results] automatic distribution not queued yet", {
      kind: error instanceof Error ? error.name : typeof error,
    });
  }
}

async function loadStudents(
  db: DbExecutor,
  tenantId: string,
  publicationId: string,
): Promise<StudentSnapshot[]> {
  const rows = await db
    .select()
    .from(ps)
    .where(and(eq(ps.tenantId, tenantId), eq(ps.publicationId, publicationId)));
  return rows.map((r) => ({
    enrollmentId: r.enrollmentId,
    studentId: r.studentId,
    subjects: r.subjects,
    complete: r.complete,
    totalObtained: r.totalObtained,
    totalMax: r.totalMax,
    percent: r.percent,
    grade: r.grade,
    passed: r.passed,
    rank: r.rank,
  }));
}

export type PublicationVersion = {
  id: string;
  version: number;
  status: ResultPublicationStatus;
  studentCount: number;
  reason: string | null;
  publishedBy: string;
  publishedAt: Date;
  withdrawnBy: string | null;
  withdrawnAt: Date | null;
  withdrawReason: string | null;
};

export type GroupResults = {
  groupKey: string;
  groupLabel: string;
  sheets: { total: number; published: number };
  /** All sheets published: results can be (or are) released. */
  ready: boolean;
  current: PublicationVersion | null;
  versions: PublicationVersion[];
  /** Marks were corrected after the current version: a corrected version can be published. */
  changedSinceCurrent: boolean;
};

export type ExamPublications = {
  canPublish: boolean;
  autoNotify: boolean;
  groups: GroupResults[];
};

/**
 * The publication state of every group of an examination, for oversight staff in its branch (null otherwise): which
 * groups are ready, released, corrected or withdrawn, every version with who published or withdrew it.
 */
export async function getExamPublications(
  db: Database,
  context: AccessContext,
  examinationId: string,
): Promise<ExamPublications | null> {
  let detail;
  try {
    detail = await getExamination(db, context, examinationId);
  } catch (error) {
    if (error instanceof ExaminationNotFoundError) return null;
    throw error;
  }
  const exam = (await examRow(db, context.tenantId, detail.id))!;
  const paperIds = detail.papers.map((p) => p.id);
  const sec = schema.schoolSections;
  const cls = schema.schoolClasses;
  const bat = schema.coachingBatches;
  const course = schema.coachingCourses;
  const sheets = paperIds.length
    ? await db
        .select({
          sectionId: sheet.sectionId,
          batchId: sheet.batchId,
          status: sheet.status,
          label: sql<string>`coalesce(${cls.name} || ' ' || ${sec.name}, ${course.name} || ' – ' || ${bat.name})`,
        })
        .from(sheet)
        .leftJoin(
          sec,
          and(eq(sec.tenantId, sheet.tenantId), eq(sec.id, sheet.sectionId)),
        )
        .leftJoin(
          cls,
          and(eq(cls.tenantId, sec.tenantId), eq(cls.id, sec.classId)),
        )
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
    : [];
  const publisher = schema.users;
  const withdrawer = alias(schema.users, "withdrawer");
  const versions = await db
    .select({
      id: pub.id,
      sectionId: pub.sectionId,
      batchId: pub.batchId,
      version: pub.version,
      status: pub.status,
      studentCount: pub.studentCount,
      reason: pub.reason,
      publishedBy: publisher.name,
      publishedAt: pub.publishedAt,
      withdrawnBy: withdrawer.name,
      withdrawnAt: pub.withdrawnAt,
      withdrawReason: pub.withdrawReason,
    })
    .from(pub)
    .innerJoin(publisher, eq(publisher.id, pub.publishedByUserId))
    .leftJoin(withdrawer, eq(withdrawer.id, pub.withdrawnByUserId))
    .where(
      and(eq(pub.tenantId, context.tenantId), eq(pub.examinationId, exam.id)),
    )
    .orderBy(desc(pub.version));
  const groups = new Map<string, GroupResults & { group: SheetGroup }>();
  for (const s of sheets) {
    const group: SheetGroup = s.sectionId
      ? { sectionId: s.sectionId }
      : { batchId: s.batchId! };
    const key = sheetGroupKey(group);
    const g = groups.get(key) ?? {
      group,
      groupKey: key,
      groupLabel: s.label,
      sheets: { total: 0, published: 0 },
      ready: false,
      current: null,
      versions: [],
      changedSinceCurrent: false,
    };
    g.sheets.total += 1;
    if (s.status === "published") g.sheets.published += 1;
    groups.set(key, g);
  }
  for (const v of versions) {
    const key = sheetGroupKey(
      v.sectionId ? { sectionId: v.sectionId } : { batchId: v.batchId! },
    );
    const g = groups.get(key);
    if (!g) continue;
    const view: PublicationVersion = {
      id: v.id,
      version: v.version,
      status: v.status as ResultPublicationStatus,
      studentCount: v.studentCount,
      reason: v.reason,
      publishedBy: v.publishedBy,
      publishedAt: v.publishedAt,
      withdrawnBy: v.withdrawnBy,
      withdrawnAt: v.withdrawnAt,
      withdrawReason: v.withdrawReason,
    };
    g.versions.push(view);
    if (view.status === "published" || view.status === "corrected")
      g.current = view;
  }
  for (const g of groups.values()) {
    g.ready = g.sheets.total > 0 && g.sheets.total === g.sheets.published;
    if (g.current && g.ready) {
      const now = await computeSnapshot(db, context.tenantId, exam, g.group);
      const before = await loadStudents(db, context.tenantId, g.current.id);
      g.changedSinceCurrent = snapshotsDiffer(now, { students: before });
    }
  }
  return {
    canPublish:
      can(context, "exams.publish") && canAccessBranch(context, exam.branchId),
    autoNotify: await autoNotifyFor(db, context.tenantId, exam),
    groups: [...groups.values()]
      .map((g) => {
        const { group, ...view } = g;
        void group;
        return view;
      })
      .sort((a, b) => compareClassNames(a.groupLabel, b.groupLabel)),
  };
}

/** The current version for each group of an examination (system use: distribution and the parent portal). */
export async function currentPublications(
  db: DbExecutor,
  tenantId: string,
  examinationId: string,
) {
  return db
    .select()
    .from(pub)
    .where(
      and(
        eq(pub.tenantId, tenantId),
        eq(pub.examinationId, examinationId),
        inArray(pub.status, ["published", "corrected"]),
      ),
    );
}

export { loadStudents as loadPublicationStudents };

// ---------------------------------------------------------------- settings

export const resultSettingsSchema = z.object({
  showRanks: z.boolean(),
  autoNotify: z.boolean(),
  rules: z
    .array(
      z.object({
        programId: idSchema.nullable(),
        category: z
          .string()
          .regex(/^[a-z_]{1,40}$/)
          .nullable(),
        autoNotify: z.boolean(),
      }),
    )
    .max(100),
});
export type ResultSettingsInput = z.input<typeof resultSettingsSchema>;

export type ResultSettingsView = {
  showRanks: boolean;
  autoNotify: boolean;
  rules: {
    programId: string | null;
    category: string | null;
    autoNotify: boolean;
  }[];
};

export async function getResultSettings(
  db: DbExecutor,
  tenantId: string,
): Promise<ResultSettingsView> {
  const [row] = await db
    .select()
    .from(schema.resultSettings)
    .where(eq(schema.resultSettings.tenantId, tenantId));
  const rules = await db
    .select({
      programId: schema.resultNotifyRules.programId,
      category: schema.resultNotifyRules.category,
      autoNotify: schema.resultNotifyRules.autoNotify,
    })
    .from(schema.resultNotifyRules)
    .where(eq(schema.resultNotifyRules.tenantId, tenantId))
    .orderBy(asc(schema.resultNotifyRules.createdAt));
  return {
    showRanks: row?.showRanks ?? false,
    autoNotify: row?.autoNotifyGuardians ?? false,
    rules,
  };
}

/**
 * Saves the institute's result settings and the automatic-notification rules (`exams.configure_notifications`, all
 * branches). The rules given replace the saved ones. Audited with what changed.
 */
export async function saveResultSettings(
  db: Database,
  context: AccessContext,
  input: ResultSettingsInput,
): Promise<void> {
  assertCan(context, "exams.configure_notifications");
  if (context.branchScope.kind !== "all") throw new ExaminationNotFoundError();
  const data = resultSettingsSchema.parse(input);
  const seen = new Set<string>();
  for (const r of data.rules) {
    if (!r.programId && !r.category)
      throw new MarkSheetStateError("A rule needs a program or an exam type.");
    const key = `${r.programId ?? ""}:${r.category ?? ""}`;
    if (seen.has(key))
      throw new MarkSheetStateError("Each program and exam type once.");
    seen.add(key);
  }
  await db.transaction(async (tx) => {
    const before = await getResultSettings(tx, context.tenantId);
    await tx
      .insert(schema.resultSettings)
      .values({
        tenantId: context.tenantId,
        showRanks: data.showRanks,
        autoNotifyGuardians: data.autoNotify,
        updatedByUserId: context.userId,
      })
      .onConflictDoUpdate({
        target: schema.resultSettings.tenantId,
        set: {
          showRanks: data.showRanks,
          autoNotifyGuardians: data.autoNotify,
          updatedByUserId: context.userId,
          updatedAt: new Date(),
        },
      });
    await tx
      .delete(schema.resultNotifyRules)
      .where(eq(schema.resultNotifyRules.tenantId, context.tenantId));
    if (data.rules.length)
      await tx.insert(schema.resultNotifyRules).values(
        data.rules.map((r) => ({
          tenantId: context.tenantId,
          programId: r.programId,
          category: r.category,
          autoNotify: r.autoNotify,
          updatedByUserId: context.userId,
        })),
      );
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "results.settings_saved",
      resourceType: "result_settings",
      resourceId: context.tenantId,
      previousValues: before,
      newValues: data,
      requestId: context.requestId ?? null,
    });
  });
}

// ---------------------------------------------------------------- who did what

export type Actor = {
  name: string;
  /** Set when the person acted through a temporary permission grant: who granted it. Never shown as the actor. */
  grantedBy: string | null;
};

export type GroupHistory = {
  groupKey: string;
  groupLabel: string;
  enteredBy: Actor[];
  submittedBy: Actor[];
  approvedBy: Actor[];
  publishedBy: Actor[];
  releasedBy: Actor[];
  sentBy: Actor[];
};

/**
 * The actual people behind an examination's results, per group: who entered marks, submitted, approved and published
 * each sheet, who released each version and who sent it to parents. When someone acted through a temporary permission
 * grant, the grantor is shown beside them, never instead of them. Oversight staff in the branch; null otherwise.
 */
export async function getExamHistory(
  db: Database,
  context: AccessContext,
  examinationId: string,
): Promise<GroupHistory[] | null> {
  let detail;
  try {
    detail = await getExamination(db, context, examinationId);
  } catch (error) {
    if (error instanceof ExaminationNotFoundError) return null;
    throw error;
  }
  const paperIds = detail.papers.map((p) => p.id);
  if (paperIds.length === 0) return [];
  type Event = {
    groupKey: string;
    kind: keyof Omit<GroupHistory, "groupKey" | "groupLabel">;
    userId: string;
    at: Date;
    permission: string;
  };
  const events: Event[] = [];
  const sheets = await db
    .select({
      id: sheet.id,
      sectionId: sheet.sectionId,
      batchId: sheet.batchId,
      submittedBy: sheet.submittedByUserId,
      submittedAt: sheet.submittedAt,
      approvedBy: sheet.approvedByUserId,
      approvedAt: sheet.approvedAt,
      publishedBy: sheet.publishedByUserId,
      publishedAt: sheet.publishedAt,
    })
    .from(sheet)
    .where(
      and(
        eq(sheet.tenantId, context.tenantId),
        inArray(sheet.examinationSubjectId, paperIds),
      ),
    );
  const keyOf = (r: { sectionId: string | null; batchId: string | null }) =>
    sheetGroupKey(
      r.sectionId ? { sectionId: r.sectionId } : { batchId: r.batchId! },
    );
  const sheetGroup = new Map(sheets.map((s) => [s.id, keyOf(s)]));
  for (const s of sheets) {
    const groupKey = keyOf(s);
    if (s.submittedBy && s.submittedAt)
      events.push({
        groupKey,
        kind: "submittedBy",
        userId: s.submittedBy,
        at: s.submittedAt,
        permission: "exams.enter",
      });
    if (s.approvedBy && s.approvedAt)
      events.push({
        groupKey,
        kind: "approvedBy",
        userId: s.approvedBy,
        at: s.approvedAt,
        permission: "exams.approve",
      });
    if (s.publishedBy && s.publishedAt)
      events.push({
        groupKey,
        kind: "publishedBy",
        userId: s.publishedBy,
        at: s.publishedAt,
        permission: "exams.publish",
      });
  }
  if (sheets.length) {
    const entered = await db
      .select({
        sheetId: mk.markSheetId,
        userId: mk.enteredByUserId,
        at: sql<Date>`min(${mk.createdAt})`,
      })
      .from(mk)
      .where(
        and(
          eq(mk.tenantId, context.tenantId),
          inArray(
            mk.markSheetId,
            sheets.map((s) => s.id),
          ),
        ),
      )
      .groupBy(mk.markSheetId, mk.enteredByUserId);
    for (const e of entered)
      events.push({
        groupKey: sheetGroup.get(e.sheetId)!,
        kind: "enteredBy",
        userId: e.userId,
        at: new Date(e.at),
        permission: "exams.enter",
      });
  }
  const versions = await db
    .select({
      sectionId: pub.sectionId,
      batchId: pub.batchId,
      userId: pub.publishedByUserId,
      at: pub.publishedAt,
    })
    .from(pub)
    .where(
      and(eq(pub.tenantId, context.tenantId), eq(pub.examinationId, detail.id)),
    );
  for (const v of versions)
    events.push({
      groupKey: keyOf(v),
      kind: "releasedBy",
      userId: v.userId,
      at: v.at,
      permission: "exams.publish",
    });
  const batches = await db
    .select({
      scope: schema.resultDistributionBatches.scope,
      userId: schema.resultDistributionBatches.initiatedByUserId,
      at: schema.resultDistributionBatches.createdAt,
      status: schema.resultDistributionBatches.status,
    })
    .from(schema.resultDistributionBatches)
    .where(
      and(
        eq(schema.resultDistributionBatches.tenantId, context.tenantId),
        eq(schema.resultDistributionBatches.examinationId, detail.id),
      ),
    );
  for (const b of batches) {
    if (b.status === "preview_ready" || b.status === "not_started") continue;
    for (const sectionId of b.scope.sectionIds)
      events.push({
        groupKey: sheetGroupKey({ sectionId }),
        kind: "sentBy",
        userId: b.userId,
        at: b.at,
        permission: "exams.distribute",
      });
    for (const batchId of b.scope.batchIds)
      events.push({
        groupKey: sheetGroupKey({ batchId }),
        kind: "sentBy",
        userId: b.userId,
        at: b.at,
        permission: "exams.distribute",
      });
  }
  const userIds = [...new Set(events.map((e) => e.userId))];
  const names = userIds.length
    ? await db
        .select({ id: schema.users.id, name: schema.users.name })
        .from(schema.users)
        .where(inArray(schema.users.id, userIds))
    : [];
  const nameOf = new Map(names.map((n) => [n.id, n.name]));
  const grantor = alias(schema.users, "grantor");
  const pg = schema.permissionGrants;
  const tm = schema.tenantMemberships;
  const grants = userIds.length
    ? await db
        .select({
          userId: tm.userId,
          permission: schema.permissions.key,
          startsAt: pg.startsAt,
          expiresAt: pg.expiresAt,
          revokedAt: pg.revokedAt,
          grantedBy: grantor.name,
        })
        .from(pg)
        .innerJoin(
          schema.permissions,
          eq(schema.permissions.id, pg.permissionId),
        )
        .innerJoin(
          tm,
          and(eq(tm.tenantId, pg.tenantId), eq(tm.id, pg.membershipId)),
        )
        .innerJoin(grantor, eq(grantor.id, pg.grantedByUserId))
        .where(
          and(eq(pg.tenantId, context.tenantId), inArray(tm.userId, userIds)),
        )
    : [];
  const grantFor = (e: Event): string | null =>
    grants.find(
      (g) =>
        g.userId === e.userId &&
        g.permission === e.permission &&
        g.startsAt <= e.at &&
        e.at < g.expiresAt &&
        (!g.revokedAt || e.at < g.revokedAt),
    )?.grantedBy ?? null;
  const groups = new Map<string, GroupHistory>();
  const results = await getExamPublications(db, context, detail.id);
  for (const g of results?.groups ?? [])
    groups.set(g.groupKey, {
      groupKey: g.groupKey,
      groupLabel: g.groupLabel,
      enteredBy: [],
      submittedBy: [],
      approvedBy: [],
      publishedBy: [],
      releasedBy: [],
      sentBy: [],
    });
  for (const e of events) {
    const g = groups.get(e.groupKey);
    if (!g) continue;
    const actor = { name: nameOf.get(e.userId) ?? "", grantedBy: grantFor(e) };
    if (
      !g[e.kind].some(
        (a) => a.name === actor.name && a.grantedBy === actor.grantedBy,
      )
    )
      g[e.kind].push(actor);
  }
  return [...groups.values()];
}

/**
 * What publishing this sheet will do, for the Publish button: whether it is the last unpublished sheet of its class or
 * batch (so results reach parents), and whether parent messages will then be queued automatically.
 */
export async function publishEffect(
  db: Database,
  context: AccessContext,
  sheetId: string,
): Promise<{ releases: boolean; autoNotify: boolean } | null> {
  const id = idSchema.safeParse(sheetId);
  if (!id.success || !can(context, "exams.publish")) return null;
  const [s] = await db
    .select({
      sectionId: sheet.sectionId,
      batchId: sheet.batchId,
      examinationId: paper.examinationId,
      branchId: sheet.branchId,
    })
    .from(sheet)
    .innerJoin(
      paper,
      and(
        eq(paper.tenantId, sheet.tenantId),
        eq(paper.id, sheet.examinationSubjectId),
      ),
    )
    .where(and(eq(sheet.tenantId, context.tenantId), eq(sheet.id, id.data)));
  if (!s || !canAccessBranch(context, s.branchId)) return null;
  const group: SheetGroup = s.sectionId
    ? { sectionId: s.sectionId }
    : { batchId: s.batchId! };
  const sheets = await groupSheets(
    db,
    context.tenantId,
    s.examinationId,
    group,
  );
  const others = sheets.filter((x) => x.id !== id.data);
  const releases = others.every((x) => x.status === "published");
  const exam = await examRow(db, context.tenantId, s.examinationId);
  return {
    releases,
    autoNotify:
      releases && !!exam && (await autoNotifyFor(db, context.tenantId, exam)),
  };
}
