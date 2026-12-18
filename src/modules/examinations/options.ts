import { and, asc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { schema, type Database } from "@/lib/db";
import {
  assertCan,
  type AccessContext,
} from "@/modules/identity-access/policy";
import type { ExaminationDetail } from "./setup";

export type Choice = { value: string; label: string };

const LIMIT = 500;

function inBranches(
  context: AccessContext,
  column: AnyPgColumn,
): SQL | undefined {
  const scope = context.branchScope;
  if (scope.kind === "all") return undefined;
  if (scope.branchIds.size === 0) return sql`false`;
  return inArray(column, [...scope.branchIds]);
}

/** Open classes, academic years and batches in the person's branches, for the new-examination form. */
export async function listExamSetupOptions(
  db: Database,
  context: AccessContext,
): Promise<{ classes: Choice[]; years: Choice[]; batches: Choice[] }> {
  assertCan(context, "exams.manage");
  const t = context.tenantId;
  const c = schema.schoolClasses;
  const br = schema.branches;
  const classes = await db
    .select({
      value: c.id,
      label: sql<string>`${c.name} || ' (' || ${br.name} || ')'`,
    })
    .from(c)
    .innerJoin(br, and(eq(br.tenantId, c.tenantId), eq(br.id, c.branchId)))
    .where(
      and(
        eq(c.tenantId, t),
        isNull(c.archivedAt),
        inBranches(context, c.branchId),
      ),
    )
    .orderBy(asc(br.name), asc(c.sortOrder), asc(c.name))
    .limit(LIMIT);
  const y = schema.academicYears;
  const years = await db
    .select({ value: y.id, label: y.name })
    .from(y)
    .where(eq(y.tenantId, t))
    .orderBy(asc(y.name))
    .limit(LIMIT);
  const b = schema.coachingBatches;
  const co = schema.coachingCourses;
  const batches = await db
    .select({
      value: b.id,
      label: sql<string>`${co.name} || ' · ' || ${b.name} || ' (' || ${br.name} || ')'`,
    })
    .from(b)
    .innerJoin(co, and(eq(co.tenantId, b.tenantId), eq(co.id, b.courseId)))
    .innerJoin(br, and(eq(br.tenantId, co.tenantId), eq(br.id, co.branchId)))
    .where(
      and(
        eq(b.tenantId, t),
        isNull(b.archivedAt),
        isNull(co.archivedAt),
        inBranches(context, co.branchId),
      ),
    )
    .orderBy(asc(br.name), asc(co.name), asc(b.name))
    .limit(LIMIT);
  return { classes, years, batches };
}

/** Subjects a new paper may use: open, in the examination's branch-program (and course), not already a paper. */
export async function listPaperSubjectOptions(
  db: Database,
  context: AccessContext,
  exam: Pick<ExaminationDetail, "branchProgramId" | "courseId" | "papers">,
): Promise<Choice[]> {
  assertCan(context, "exams.manage");
  const s = schema.subjects;
  const rows = await db
    .select({ value: s.id, label: s.name })
    .from(s)
    .where(
      and(
        eq(s.tenantId, context.tenantId),
        eq(s.branchProgramId, exam.branchProgramId),
        isNull(s.archivedAt),
        exam.courseId
          ? sql`exists (select 1 from ${schema.coachingCourseSubjects} cs where cs.tenant_id = ${s.tenantId}
              and cs.subject_id = ${s.id} and cs.course_id = ${exam.courseId})`
          : undefined,
      ),
    )
    .orderBy(asc(s.sortOrder), asc(s.name))
    .limit(LIMIT);
  const taken = new Set(exam.papers.map((p) => p.subjectId));
  return rows.filter((r) => !taken.has(r.value));
}
