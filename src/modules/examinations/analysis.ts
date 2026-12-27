import { compareClassNames } from "@/lib/text";
import { and, asc, eq, inArray } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type {
  ExaminationCategory,
  ExaminationKind,
  PublishedPaper,
  PublishedSubject,
} from "@/lib/db/schema";
import {
  assertCan,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { canTeachGroup } from "@/modules/staff";
import { fromHundredths, percentHundredths, toHundredths } from "./grading";
import { sheetGroupKey, type SheetGroup } from "./marks";
import { overseesExams } from "./setup";
import { idSchema } from "./validators";

/**
 * Examination analysis (Phase 41, ADR-0049). Reads ONLY published results: the current version of each section's or
 * batch's results (`result_publication_students`). Draft, submitted, approved and unpublished marks are never counted,
 * and a missing mark is left out of the figures, never counted as zero. Oversight staff see every group in their
 * branches; a teacher sees only the sections and batches they teach.
 */
const pub = schema.resultPublications;
const ps = schema.resultPublicationStudents;
const ex = schema.examinations;

export type SubjectStats = {
  /** Students with a mark (absent and missing are not counted). */
  marked: number;
  absent: number;
  missing: number;
  /** Percentages of the maximum, as strings ("72.5"), or null when nobody has a mark. */
  averagePercent: string | null;
  highest: string | null;
  lowest: string | null;
  /** Share of marked students who passed the paper, or null when nobody has a mark. */
  passPercent: string | null;
};

/** Pure: figures for one paper from published subject results. Absent counts as not passed but not in the average. */
export function subjectStats(
  maxMarks: string,
  results: (Pick<PublishedSubject, "absent" | "marks" | "passed"> | null)[],
): SubjectStats {
  let absent = 0;
  let missing = 0;
  let passed = 0;
  const marks: number[] = [];
  for (const r of results) {
    if (!r || (!r.absent && r.marks === null)) missing += 1;
    else if (r.absent) absent += 1;
    else {
      marks.push(toHundredths(r.marks!));
      if (r.passed) passed += 1;
    }
  }
  const max = toHundredths(maxMarks);
  if (marks.length === 0 || max === 0)
    return {
      marked: 0,
      absent,
      missing,
      averagePercent: null,
      highest: null,
      lowest: null,
      passPercent: null,
    };
  const sum = marks.reduce((a, b) => a + b, 0);
  return {
    marked: marks.length,
    absent,
    missing,
    // Average of marks as a percentage of the maximum: sum ÷ (count × max).
    averagePercent: fromHundredths(percentHundredths(sum, marks.length * max)),
    highest: fromHundredths(Math.max(...marks)),
    lowest: fromHundredths(Math.min(...marks)),
    passPercent: fromHundredths(
      percentHundredths(passed * 100, marks.length * 100),
    ),
  };
}

/** Pure: average percentage and pass share of complete students in one group. */
export function groupSummary(
  students: {
    complete: boolean;
    percent: string | null;
    passed: boolean | null;
  }[],
): {
  complete: number;
  averagePercent: string | null;
  passPercent: string | null;
} {
  const done = students.filter((s) => s.complete && s.percent !== null);
  if (done.length === 0)
    return { complete: 0, averagePercent: null, passPercent: null };
  const sum = done.reduce((a, s) => a + toHundredths(s.percent!), 0);
  return {
    complete: done.length,
    averagePercent: fromHundredths(Math.round(sum / done.length)),
    passPercent: fromHundredths(
      percentHundredths(
        done.filter((s) => s.passed).length * 100,
        done.length * 100,
      ),
    ),
  };
}

export type GroupAnalysis = {
  groupKey: string;
  groupLabel: string;
  version: number;
  studentCount: number;
  summary: ReturnType<typeof groupSummary>;
  subjects: (SubjectStats & {
    paperId: string;
    subjectName: string;
    maxMarks: string;
  })[];
};

export type ExamAnalysis = {
  examinationId: string;
  name: string;
  kind: ExaminationKind;
  category: ExaminationCategory;
  /** One per section or batch whose results are published and which this person may see. */
  groups: GroupAnalysis[];
  /** All the groups above together, per paper. */
  overall: GroupAnalysis["subjects"];
  /** Whether some published groups were left out because this person does not teach them. */
  limitedToOwnGroups: boolean;
};

const groupOf = (row: {
  sectionId: string | null;
  batchId: string | null;
}): SheetGroup =>
  row.sectionId ? { sectionId: row.sectionId } : { batchId: row.batchId! };

async function mayReadGroup(
  db: Database,
  context: AccessContext,
  group: SheetGroup,
) {
  return overseesExams(context) || canTeachGroup(db, context, group);
}

async function labelsOf(
  db: Database,
  tenantId: string,
  rows: { sectionId: string | null; batchId: string | null }[],
): Promise<Map<string, string>> {
  const sec = schema.schoolSections;
  const cls = schema.schoolClasses;
  const bat = schema.coachingBatches;
  const course = schema.coachingCourses;
  const out = new Map<string, string>();
  const sectionIds = [
    ...new Set(rows.flatMap((r) => (r.sectionId ? [r.sectionId] : []))),
  ];
  const batchIds = [
    ...new Set(rows.flatMap((r) => (r.batchId ? [r.batchId] : []))),
  ];
  if (sectionIds.length)
    for (const r of await db
      .select({ id: sec.id, c: cls.name, s: sec.name })
      .from(sec)
      .innerJoin(
        cls,
        and(eq(cls.tenantId, sec.tenantId), eq(cls.id, sec.classId)),
      )
      .where(and(eq(sec.tenantId, tenantId), inArray(sec.id, sectionIds))))
      out.set(sheetGroupKey({ sectionId: r.id }), `${r.c} ${r.s}`);
  if (batchIds.length)
    for (const r of await db
      .select({ id: bat.id, c: course.name, b: bat.name })
      .from(bat)
      .innerJoin(
        course,
        and(eq(course.tenantId, bat.tenantId), eq(course.id, bat.courseId)),
      )
      .where(and(eq(bat.tenantId, tenantId), inArray(bat.id, batchIds))))
      out.set(sheetGroupKey({ batchId: r.id }), `${r.c} – ${r.b}`);
  return out;
}

function analyse(
  papers: PublishedPaper[],
  students: { subjects: PublishedSubject[] }[],
): GroupAnalysis["subjects"] {
  return papers.map((p) => ({
    paperId: p.paperId,
    subjectName: p.subjectName,
    maxMarks: fromHundredths(toHundredths(p.maxMarks)),
    ...subjectStats(
      p.maxMarks,
      students.map(
        (s) => s.subjects.find((x) => x.paperId === p.paperId) ?? null,
      ),
    ),
  }));
}

/**
 * Per subject average, highest, lowest and pass % for each section or batch with published results, side by side,
 * and all of them together. Null for a missing examination, another institute's, or one outside the person's branches.
 */
export async function getExamAnalysis(
  db: Database,
  context: AccessContext,
  examinationId: string,
): Promise<ExamAnalysis | null> {
  assertCan(context, "exams.read");
  const id = idSchema.safeParse(examinationId);
  if (!id.success) return null;
  const [exam] = await db
    .select({
      id: ex.id,
      name: ex.name,
      kind: ex.kind,
      category: ex.category,
      branchId: ex.branchId,
    })
    .from(ex)
    .where(and(eq(ex.tenantId, context.tenantId), eq(ex.id, id.data)));
  if (!exam || !canAccessBranch(context, exam.branchId)) return null;
  const publications = await db
    .select({
      id: pub.id,
      sectionId: pub.sectionId,
      batchId: pub.batchId,
      version: pub.version,
      papers: pub.papers,
    })
    .from(pub)
    .where(
      and(
        eq(pub.tenantId, context.tenantId),
        eq(pub.examinationId, exam.id),
        inArray(pub.status, ["published", "corrected"]),
      ),
    );
  const visible = [];
  for (const p of publications)
    if (await mayReadGroup(db, context, groupOf(p))) visible.push(p);
  // A teacher who teaches none of the published groups sees nothing, the same as a missing examination.
  if (!overseesExams(context) && visible.length === 0) return null;
  const students = visible.length
    ? await db
        .select({
          publicationId: ps.publicationId,
          subjects: ps.subjects,
          complete: ps.complete,
          percent: ps.percent,
          passed: ps.passed,
        })
        .from(ps)
        .where(
          and(
            eq(ps.tenantId, context.tenantId),
            inArray(
              ps.publicationId,
              visible.map((p) => p.id),
            ),
          ),
        )
    : [];
  const labels = await labelsOf(db, context.tenantId, visible);
  const groups: GroupAnalysis[] = visible
    .map((p) => {
      const mine = students.filter((s) => s.publicationId === p.id);
      return {
        groupKey: sheetGroupKey(groupOf(p)),
        groupLabel: labels.get(sheetGroupKey(groupOf(p))) ?? "",
        version: p.version,
        studentCount: mine.length,
        summary: groupSummary(mine),
        subjects: analyse(p.papers, mine),
      };
    })
    .sort((a, b) => compareClassNames(a.groupLabel, b.groupLabel));
  const papers = visible[0]?.papers ?? [];
  return {
    examinationId: exam.id,
    name: exam.name,
    kind: exam.kind as ExaminationKind,
    category: exam.category as ExaminationCategory,
    groups,
    overall: analyse(papers, students),
    limitedToOwnGroups: visible.length < publications.length,
  };
}

export type TrendPoint = {
  examinationId: string;
  examName: string;
  category: ExaminationCategory;
  heldOn: string | null;
  publishedAt: Date;
  complete: boolean;
  percent: string | null;
  grade: string | null;
  /** The group's average for the same examination, for comparison. */
  groupAveragePercent: string | null;
};

export type StudentTrend = {
  enrollmentId: string;
  studentName: string;
  points: TrendPoint[];
};

/**
 * One enrollment's published results across examinations, oldest first (chapter, weekly and mock tests in coaching;
 * unit tests and terms in school), each with its group's average. Only groups the person may read.
 */
export async function getStudentTrend(
  db: Database,
  context: AccessContext,
  enrollmentId: string,
  filter: { categories?: ExaminationCategory[] } = {},
): Promise<StudentTrend | null> {
  assertCan(context, "exams.read");
  const id = idSchema.safeParse(enrollmentId);
  if (!id.success) return null;
  const en = schema.studentEnrollments;
  const st = schema.students;
  const [enrollment] = await db
    .select({ id: en.id, branchId: en.branchId, studentName: st.fullName })
    .from(en)
    .innerJoin(st, and(eq(st.tenantId, en.tenantId), eq(st.id, en.studentId)))
    .where(and(eq(en.tenantId, context.tenantId), eq(en.id, id.data)));
  if (!enrollment || !canAccessBranch(context, enrollment.branchId))
    return null;
  const rows = await db
    .select({
      publicationId: pub.id,
      sectionId: pub.sectionId,
      batchId: pub.batchId,
      examinationId: ex.id,
      examName: ex.name,
      category: ex.category,
      heldOn: ex.startsOn,
      publishedAt: pub.publishedAt,
      complete: ps.complete,
      percent: ps.percent,
      grade: ps.grade,
    })
    .from(ps)
    .innerJoin(
      pub,
      and(eq(pub.tenantId, ps.tenantId), eq(pub.id, ps.publicationId)),
    )
    .innerJoin(
      ex,
      and(eq(ex.tenantId, pub.tenantId), eq(ex.id, pub.examinationId)),
    )
    .where(
      and(
        eq(ps.tenantId, context.tenantId),
        eq(ps.enrollmentId, enrollment.id),
        inArray(pub.status, ["published", "corrected"]),
        filter.categories?.length
          ? inArray(ex.category, filter.categories)
          : undefined,
      ),
    )
    .orderBy(asc(ex.startsOn), asc(pub.publishedAt));
  const visible = [];
  for (const r of rows)
    if (await mayReadGroup(db, context, groupOf(r))) visible.push(r);
  if (rows.length > 0 && visible.length === 0) return null;
  const peers = visible.length
    ? await db
        .select({
          publicationId: ps.publicationId,
          complete: ps.complete,
          percent: ps.percent,
          passed: ps.passed,
        })
        .from(ps)
        .where(
          and(
            eq(ps.tenantId, context.tenantId),
            inArray(
              ps.publicationId,
              visible.map((r) => r.publicationId),
            ),
          ),
        )
    : [];
  return {
    enrollmentId: enrollment.id,
    studentName: enrollment.studentName,
    points: visible.map((r) => ({
      examinationId: r.examinationId,
      examName: r.examName,
      category: r.category as ExaminationCategory,
      heldOn: r.heldOn,
      publishedAt: r.publishedAt,
      complete: r.complete,
      percent:
        r.percent === null ? null : fromHundredths(toHundredths(r.percent)),
      grade: r.grade,
      groupAveragePercent: groupSummary(
        peers.filter((p) => p.publicationId === r.publicationId),
      ).averagePercent,
    })),
  };
}

/** The students of a group's published results, for the trend picker. */
export async function listAnalysedStudents(
  db: Database,
  context: AccessContext,
  examinationId: string,
  groupKey: string,
): Promise<
  { enrollmentId: string; fullName: string; percent: string | null }[]
> {
  const analysis = await getExamAnalysis(db, context, examinationId);
  if (!analysis || !analysis.groups.some((g) => g.groupKey === groupKey))
    return [];
  const st = schema.students;
  const rows = await db
    .select({
      enrollmentId: ps.enrollmentId,
      fullName: st.fullName,
      percent: ps.percent,
      sectionId: pub.sectionId,
      batchId: pub.batchId,
    })
    .from(ps)
    .innerJoin(
      pub,
      and(eq(pub.tenantId, ps.tenantId), eq(pub.id, ps.publicationId)),
    )
    .innerJoin(st, and(eq(st.tenantId, ps.tenantId), eq(st.id, ps.studentId)))
    .where(
      and(
        eq(ps.tenantId, context.tenantId),
        eq(pub.examinationId, analysis.examinationId),
        inArray(pub.status, ["published", "corrected"]),
      ),
    )
    .orderBy(asc(st.fullName));
  return rows
    .filter((r) => sheetGroupKey(groupOf(r)) === groupKey)
    .map((r) => ({
      enrollmentId: r.enrollmentId,
      fullName: r.fullName,
      percent:
        r.percent === null ? null : fromHundredths(toHundredths(r.percent)),
    }));
}
