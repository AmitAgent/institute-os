import { and, desc, eq, inArray } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type {
  ExaminationCategory,
  ExaminationKind,
  PublishedSubject,
} from "@/lib/db/schema";
import type { StorageAdapter } from "@/integrations/storage/types";
import {
  guardianCardFileId,
  latestCardsForEnrollments,
  type GuardianReportCard,
} from "@/modules/examinations/report-cards";
import { signedFileLink } from "@/modules/files/files";
import type { AccessContext } from "@/modules/identity-access/policy";
import { getMyChild, getMyChildFees, listMyChildren } from "./children";

/**
 * A child's results for the parent portal (Phase 40, ADR-0048), through the child access layer: only a child this
 * parent may see, only when the link allows "results", only enrollments visible to guardians, and only the CURRENT
 * published (or corrected) version of each examination. Draft, submitted, approved-but-unpublished, superseded and
 * withdrawn results are never read here: this module reads `result_publication_students`, which holds only what was
 * published. A missing mark stays missing (null), never zero. Ranks only when the institute turned them on.
 */
export type ChildResultSubject = {
  subjectName: string;
  maxMarks: string;
  absent: boolean;
  /** null and not absent: no mark was entered. */
  marks: string | null;
  grade: string | null;
  passed: boolean | null;
};

export type ChildExamResult = {
  publicationId: string;
  examName: string;
  kind: ExaminationKind;
  category: ExaminationCategory;
  groupLabel: string;
  version: number;
  corrected: boolean;
  publishedAt: Date;
  subjects: ChildResultSubject[];
  complete: boolean;
  totalObtained: string | null;
  totalMax: string | null;
  percent: string | null;
  grade: string | null;
  passed: boolean | null;
  rank: number | null;
  classSize: number;
};

export type ChildResults = {
  studentId: string;
  fullName: string;
  enrollments: {
    enrollmentId: string;
    branchName: string;
    programName: string;
    results: ChildExamResult[];
    /** The latest report card of each kind, while every result it printed is still current (Phase 41). */
    reportCards: GuardianReportCard[];
  }[];
};

export const PARENT_RESULTS_LIMIT = 100;

/** "85.00" → "85", "42.50" → "42.5": numbers as a parent reads them. */
const plain = (v: string | null) => (v === null ? null : String(Number(v)));

export async function getMyChildResults(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<ChildResults | null> {
  const child = await getMyChild(db, context, studentId);
  if (!child || !child.permittedAccess.includes("results")) return null;
  return publishedResultsFor(db, context.tenantId, child, child.enrollments);
}

/**
 * The current published results and report cards of one student's given enrollments. The CALLER decides who may see
 * them (a parent through `getMyChild`, a student through their own sign-in, Phase 47); this reads only published or
 * corrected versions and never takes a tenant from anywhere but the caller's context.
 */
export async function publishedResultsFor(
  db: Database,
  tenantId: string,
  child: { studentId: string; fullName: string },
  enrollments: {
    enrollmentId: string;
    branchName: string;
    programName: string;
  }[],
): Promise<ChildResults> {
  const context = { tenantId };
  const ids = enrollments.map((e) => e.enrollmentId);
  const pub = schema.resultPublications;
  const ps = schema.resultPublicationStudents;
  const ex = schema.examinations;
  const sec = schema.schoolSections;
  const cls = schema.schoolClasses;
  const bat = schema.coachingBatches;
  const course = schema.coachingCourses;
  const rows = ids.length
    ? await db
        .select({
          enrollmentId: ps.enrollmentId,
          publicationId: pub.id,
          examName: ex.name,
          kind: ex.kind,
          category: ex.category,
          version: pub.version,
          status: pub.status,
          publishedAt: pub.publishedAt,
          papers: pub.papers,
          classSize: pub.studentCount,
          subjects: ps.subjects,
          complete: ps.complete,
          totalObtained: ps.totalObtained,
          totalMax: ps.totalMax,
          percent: ps.percent,
          grade: ps.grade,
          passed: ps.passed,
          rank: ps.rank,
          sectionName: sec.name,
          className: cls.name,
          batchName: bat.name,
          courseName: course.name,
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
        .leftJoin(
          sec,
          and(eq(sec.tenantId, pub.tenantId), eq(sec.id, pub.sectionId)),
        )
        .leftJoin(
          cls,
          and(eq(cls.tenantId, sec.tenantId), eq(cls.id, sec.classId)),
        )
        .leftJoin(
          bat,
          and(eq(bat.tenantId, pub.tenantId), eq(bat.id, pub.batchId)),
        )
        .leftJoin(
          course,
          and(eq(course.tenantId, bat.tenantId), eq(course.id, bat.courseId)),
        )
        .where(
          and(
            eq(ps.tenantId, context.tenantId),
            eq(ps.studentId, child.studentId),
            inArray(ps.enrollmentId, ids),
            inArray(pub.status, ["published", "corrected"]),
          ),
        )
        .orderBy(desc(pub.publishedAt))
        .limit(PARENT_RESULTS_LIMIT)
    : [];
  const [settings] = await db
    .select({ showRanks: schema.resultSettings.showRanks })
    .from(schema.resultSettings)
    .where(eq(schema.resultSettings.tenantId, context.tenantId));
  const showRanks = settings?.showRanks ?? false;
  const cards = await latestCardsForEnrollments(db, context.tenantId, ids);
  return {
    studentId: child.studentId,
    fullName: child.fullName,
    enrollments: enrollments.map((e) => ({
      enrollmentId: e.enrollmentId,
      branchName: e.branchName,
      programName: e.programName,
      reportCards: cards.filter((c) => c.enrollmentId === e.enrollmentId),
      results: rows
        .filter((r) => r.enrollmentId === e.enrollmentId)
        .map((r) => {
          const byPaper = new Map<string, PublishedSubject>(
            r.subjects.map((s) => [s.paperId, s]),
          );
          return {
            publicationId: r.publicationId,
            examName: r.examName,
            kind: r.kind as ExaminationKind,
            category: r.category as ExaminationCategory,
            groupLabel: r.sectionName
              ? `${r.className ?? ""} ${r.sectionName}`.trim()
              : `${r.courseName ?? ""} – ${r.batchName ?? ""}`,
            version: r.version,
            corrected: r.status === "corrected",
            publishedAt: r.publishedAt,
            subjects: r.papers.map((p) => {
              const s = byPaper.get(p.paperId);
              return {
                subjectName: p.subjectName,
                maxMarks: plain(p.maxMarks)!,
                absent: s?.absent ?? false,
                marks: plain(s?.marks ?? null),
                grade: s?.grade ?? null,
                passed: s?.passed ?? null,
              };
            }),
            complete: r.complete,
            totalObtained: plain(r.totalObtained),
            totalMax: plain(r.totalMax),
            percent: plain(r.percent),
            grade: r.grade,
            passed: r.passed,
            rank: showRanks ? r.rank : null,
            classSize: r.classSize,
          };
        }),
    })),
  };
}

/**
 * A five-minute link to one of this child's report cards, or null: the child must be the parent's, the link must
 * share results, and the card must be one offered on the Results page (latest, printed from current results). Audited.
 */
export async function myChildReportCardLink(
  db: Database,
  storage: StorageAdapter,
  context: AccessContext,
  studentId: string,
  cardId: string,
): Promise<string | null> {
  const child = await getMyChild(db, context, studentId);
  if (!child || !child.permittedAccess.includes("results")) return null;
  const fileId = await guardianCardFileId(
    db,
    context.tenantId,
    child.enrollments.map((e) => e.enrollmentId),
    cardId,
  );
  if (!fileId) return null;
  return signedFileLink(db, storage, context, fileId, "report_card.parent");
}

export type ChildFeesSummary = {
  studentId: string;
  fullName: string;
  /** False when the link does not include fees: no figures are shown. */
  feesVisible: boolean;
  outstandingPaise: number;
  overduePaise: number;
};

/** The fees tab: one line per child (outstanding and overdue), linking to each child's page. */
export async function listMyChildrenFees(
  db: Database,
  context: AccessContext,
): Promise<ChildFeesSummary[]> {
  const children = await listMyChildren(db, context);
  const out: ChildFeesSummary[] = [];
  for (const child of children) {
    const fees = child.permittedAccess.includes("fees")
      ? await getMyChildFees(db, context, child.studentId)
      : null;
    out.push({
      studentId: child.studentId,
      fullName: child.fullName,
      feesVisible: fees !== null,
      outstandingPaise:
        fees?.enrollments.reduce((s, e) => s + e.outstandingPaise, 0) ?? 0,
      overduePaise:
        fees?.enrollments.reduce((s, e) => s + e.overduePaise, 0) ?? 0,
    });
  }
  return out;
}
