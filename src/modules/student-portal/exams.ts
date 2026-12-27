import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { StudentGroups } from "@/modules/learning/student";

/**
 * Upcoming examinations of a student's own classes and batches (Phase 98, ADR-0055 point 5): name, dates and the
 * subject of each paper still to come. Never marks, marking progress or who set the paper.
 */
export type UpcomingExam = {
  name: string;
  groupName: string;
  /** The first and last day still ahead, or the examination's own dates when its papers have none. */
  from: string;
  to: string;
  /** Papers still to come, in date order. Empty when the institute gave only the examination's dates. */
  papers: { day: string; subjectName: string }[];
};

export type ExamRow = {
  examId: string;
  name: string;
  groupName: string;
  startsOn: string | null;
  endsOn: string | null;
  /** One row per paper; both null when the examination has none. */
  subjectName: string | null;
  heldOn: string | null;
};

/** What is still ahead on `today`, nearest first. An examination without any date is left out. Pure. */
export function upcomingFrom(rows: ExamRow[], today: string): UpcomingExam[] {
  const exams = new Map<string, ExamRow[]>();
  for (const row of rows)
    exams.set(row.examId, [...(exams.get(row.examId) ?? []), row]);
  const out: UpcomingExam[] = [];
  for (const list of exams.values()) {
    const { name, groupName, startsOn, endsOn } = list[0]!;
    const papers = list
      .flatMap((r) =>
        r.heldOn && r.heldOn >= today
          ? [{ day: r.heldOn, subjectName: r.subjectName ?? "" }]
          : [],
      )
      .sort(
        (a, b) =>
          a.day.localeCompare(b.day) ||
          a.subjectName.localeCompare(b.subjectName),
      );
    if (papers.length) {
      out.push({
        name,
        groupName,
        from: papers[0]!.day,
        to: papers.at(-1)!.day,
        papers,
      });
      continue;
    }
    // Every paper has its date and all are over, whatever the examination's last day says.
    if (list.every((r) => r.heldOn)) continue;
    const from = startsOn ?? endsOn;
    const to = endsOn ?? startsOn;
    if (from && to && to >= today)
      out.push({
        name,
        groupName,
        from: from < today ? today : from,
        to,
        papers: [],
      });
  }
  return out.sort(
    (a, b) => a.from.localeCompare(b.from) || a.name.localeCompare(b.name),
  );
}

/** Rows for `upcomingFrom`. The caller has already decided whose groups these are. */
export async function examsForGroups(
  db: Database,
  tenantId: string,
  groups: StudentGroups,
): Promise<ExamRow[]> {
  if (groups.sectionIds.length === 0 && groups.batchIds.length === 0) return [];
  const ex = schema.examinations;
  const paper = schema.examinationSubjects;
  const subj = schema.subjects;
  const sec = schema.schoolSections;
  const cls = schema.schoolClasses;
  const bat = schema.coachingBatches;
  const sections = groups.sectionIds.length
    ? await db
        .select({ classId: sec.classId, yearId: sec.academicYearId })
        .from(sec)
        .where(
          and(eq(sec.tenantId, tenantId), inArray(sec.id, groups.sectionIds)),
        )
    : [];
  const mine = [
    // A school examination is for one class in one academic year: both must be the student's.
    ...sections.map((s) =>
      and(eq(ex.classId, s.classId), eq(ex.academicYearId, s.yearId)),
    ),
    ...(groups.batchIds.length ? [inArray(ex.batchId, groups.batchIds)] : []),
  ];
  if (mine.length === 0) return [];
  const rows = await db
    .select({
      examId: ex.id,
      name: ex.name,
      className: cls.name,
      batchName: bat.name,
      startsOn: ex.startsOn,
      endsOn: ex.endsOn,
      subjectName: subj.name,
      heldOn: paper.heldOn,
    })
    .from(ex)
    .leftJoin(cls, and(eq(cls.tenantId, ex.tenantId), eq(cls.id, ex.classId)))
    .leftJoin(bat, and(eq(bat.tenantId, ex.tenantId), eq(bat.id, ex.batchId)))
    .leftJoin(
      paper,
      and(eq(paper.tenantId, ex.tenantId), eq(paper.examinationId, ex.id)),
    )
    .leftJoin(
      subj,
      and(eq(subj.tenantId, paper.tenantId), eq(subj.id, paper.subjectId)),
    )
    .where(and(eq(ex.tenantId, tenantId), isNull(ex.archivedAt), or(...mine)))
    .orderBy(asc(ex.id));
  return rows.map(({ className, batchName, ...r }) => ({
    ...r,
    groupName: className ?? batchName ?? "",
  }));
}
