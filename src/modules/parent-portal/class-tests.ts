import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { AccessContext } from "@/modules/identity-access/policy";
import { getMyChild } from "./children";

/**
 * Class-test marks a subject teacher shared before approval (ADR-0089), for one child, through the child access layer:
 * only a child this parent may see, only when the link allows "results", only enrollments visible to guardians. Only the
 * current version, and only until the test's results are released: from then on parents see those (`results.ts`), and a
 * withdrawn release does not bring the share back. Nothing about the class: no rank, size, average or other child.
 */
export type ChildClassTest = {
  shareId: string;
  enrollmentId: string;
  examName: string;
  subjectName: string;
  absent: boolean;
  marks: string | null;
  maxMarks: string;
  grade: string | null;
  passed: boolean | null;
  corrected: boolean;
  /** When this version was shared (for a corrected mark: when it was corrected). */
  sharedAt: Date;
};

export async function getMyChildClassTests(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<ChildClassTest[]> {
  const child = await getMyChild(db, context, studentId);
  if (!child || !child.permittedAccess.includes("results")) return [];
  const ids = child.enrollments.map((e) => e.enrollmentId);
  if (ids.length === 0) return [];
  const share = schema.classTestShares;
  const paper = schema.examinationSubjects;
  const ex = schema.examinations;
  const sheet = schema.markSheets;
  const rows = await db
    .select({
      shareId: share.id,
      enrollmentId: share.enrollmentId,
      examName: ex.name,
      subjectName: schema.subjects.name,
      absent: share.absent,
      marks: share.marks,
      maxMarks: share.maxMarks,
      grade: share.grade,
      passed: share.passed,
      status: share.status,
      sharedAt: share.sharedAt,
    })
    .from(share)
    .innerJoin(
      sheet,
      and(eq(sheet.tenantId, share.tenantId), eq(sheet.id, share.markSheetId)),
    )
    .innerJoin(
      paper,
      and(
        eq(paper.tenantId, share.tenantId),
        eq(paper.id, share.examinationSubjectId),
      ),
    )
    .innerJoin(
      ex,
      and(eq(ex.tenantId, paper.tenantId), eq(ex.id, paper.examinationId)),
    )
    .innerJoin(
      schema.subjects,
      and(
        eq(schema.subjects.tenantId, paper.tenantId),
        eq(schema.subjects.id, paper.subjectId),
      ),
    )
    .where(
      and(
        eq(share.tenantId, context.tenantId),
        eq(share.studentId, child.studentId),
        inArray(share.enrollmentId, ids),
        inArray(share.status, ["shared", "corrected"]),
        sql`not exists (select 1 from result_publications r where r.tenant_id = ${share.tenantId}
          and r.examination_id = ${ex.id}
          and (r.section_id = ${sheet.sectionId} or r.batch_id = ${sheet.batchId}))`,
      ),
    )
    .orderBy(desc(share.sharedAt))
    .limit(100);
  return rows.map(({ status, ...r }) => ({
    ...r,
    marks: r.marks === null ? null : String(Number(r.marks)),
    maxMarks: String(Number(r.maxMarks)),
    corrected: status === "corrected",
  }));
}
