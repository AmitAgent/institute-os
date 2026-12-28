import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import {
  assertCan,
  can,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { compareClassNames } from "@/lib/text";
import { PEOPLE_PAGE_SIZE } from "./constants";
import {
  containsPattern,
  normalisePage,
  seesPeopleRecords,
  studentVisibility,
  tenantNameFilter,
} from "./shared";
import type { StudentSummary } from "./students";
import { parseSearch } from "./validators";

/**
 * The Students page (Phase 108, ADR-0009 addendum): each student with their class or batch, admission number and
 * guardian. Search matches the name, the admission number and, for whoever may see guardians, a guardian's phone.
 *
 * Who sees what is as on the student's own page. A guardian's name and phone need `guardians.read` in all branches;
 * for anyone else they are neither returned nor SEARCHED, so a search can not be used to test whose number it is.
 * Someone limited to some branches sees only the classes and batches of those branches. A phone only finds a row in this
 * list: it never links anyone and grants nothing.
 */
export type StudentRow = StudentSummary & {
  /** Current classes and batches of active enrollments, school classes first. */
  groups: string[];
  /** One guardian to call. Null when there is none, or when this person may not see guardians. */
  guardian: { fullName: string; phone: string } | null;
};

export type StudentRows = {
  items: StudentRow[];
  page: number;
  hasNext: boolean;
};

export const canSeeStudentGuardians = (context: AccessContext): boolean =>
  can(context, "guardians.read") && seesPeopleRecords(context);

/** Fewer digits than this would match half of the phone numbers. */
const MIN_PHONE_DIGITS = 4;

/** The digits to look for when a search can be a phone number: "+91 98765 43210" and "098765-43210" → "9876543210". */
export function phoneSearchDigits(search: string | null): string | null {
  if (!search || !/^[0-9+()\-\s]+$/.test(search)) return null;
  const digits = search
    .replace(/[^0-9+]/g, "")
    .replace(/^(\+91|0+)/, "")
    .replace(/\D/g, "");
  return digits.length < MIN_PHONE_DIGITS ? null : digits.slice(-10);
}

const digitsOf = (phone: string) => phone.replace(/\D/g, "");

export async function listStudentRows(
  db: Database,
  context: AccessContext,
  options: { search?: string; page?: number } = {},
): Promise<StudentRows> {
  assertCan(context, "students.read");
  const { tenantId } = context;
  const page = normalisePage(options.page);
  const search = parseSearch(options.search);
  const withGuardians = canSeeStudentGuardians(context);
  const digits = withGuardians ? phoneSearchDigits(search) : null;
  const s = schema.students;
  const l = schema.studentGuardians;
  const g = schema.guardians;

  const matches: (SQL | undefined)[] = [];
  if (search) {
    matches.push(
      tenantNameFilter(tenantId, s, search),
      sql`${s.admissionNumber} ilike ${containsPattern(search)}`,
    );
    if (digits)
      matches.push(
        sql`exists (select 1 from ${l} join ${g} on ${g.tenantId} = ${l.tenantId} and ${g.id} = ${l.guardianId}
          where ${l.tenantId} = ${s.tenantId} and ${l.studentId} = ${s.id} and ${l.accessStatus} = 'active'
            and regexp_replace(${g.phone}, '[^0-9]', '', 'g') like ${`%${digits}%`})`,
      );
  }
  const found = await db
    .select({
      id: s.id,
      fullName: s.fullName,
      dateOfBirth: s.dateOfBirth,
      admissionNumber: s.admissionNumber,
    })
    .from(s)
    .where(
      and(
        eq(s.tenantId, tenantId),
        search ? or(...matches) : undefined,
        studentVisibility(context) ?? undefined,
      ),
    )
    .orderBy(asc(s.fullName), asc(s.id))
    .limit(PEOPLE_PAGE_SIZE + 1)
    .offset((page - 1) * PEOPLE_PAGE_SIZE);
  const students = found.slice(0, PEOPLE_PAGE_SIZE);
  const hasNext = found.length > PEOPLE_PAGE_SIZE;
  if (students.length === 0) return { items: [], page, hasNext };

  const ids = students.map((student) => student.id);
  const [groups, guardians] = await Promise.all([
    currentGroupsOf(db, context, ids),
    withGuardians ? guardiansOf(db, tenantId, ids) : [],
  ]);
  return {
    items: students.map((student) => {
      const theirs = guardians.filter((x) => x.studentId === student.id);
      // The guardian whose number was typed, so it is clear why the student is in the list.
      const shown =
        (digits && theirs.find((x) => digitsOf(x.phone).includes(digits))) ||
        theirs[0];
      return {
        ...student,
        groups: groups
          .filter((x) => x.studentId === student.id)
          .map((x) => x.label),
        guardian: shown
          ? { fullName: shown.fullName, phone: shown.phone }
          : null,
      };
    }),
    page,
    hasNext,
  };
}

/** The guardian to call first comes first: the primary contact, then a verified one, then the oldest link. */
function guardiansOf(db: Database, tenantId: string, studentIds: string[]) {
  const l = schema.studentGuardians;
  const g = schema.guardians;
  return db
    .select({ studentId: l.studentId, fullName: g.fullName, phone: g.phone })
    .from(l)
    .innerJoin(g, and(eq(g.tenantId, l.tenantId), eq(g.id, l.guardianId)))
    .where(
      and(
        eq(l.tenantId, tenantId),
        inArray(l.studentId, studentIds),
        eq(l.accessStatus, "active"),
      ),
    )
    .orderBy(
      desc(l.isPrimaryContact),
      desc(sql`${l.verificationStatus} = 'verified'`),
      asc(l.createdAt),
      asc(l.id),
    );
}

export type CurrentGroup = {
  studentId: string;
  /** The section or batch. */
  id: string;
  label: string;
  branchName: string;
};

/**
 * The classes and batches these students are in now, in the branches this person works in. `studentIds` can also be a
 * subquery, for a long list.
 */
export async function currentGroupsOf(
  db: Database,
  context: AccessContext,
  studentIds: string[] | SQL,
): Promise<CurrentGroup[]> {
  const e = schema.studentEnrollments;
  const p = schema.enrollmentPlacements;
  const y = schema.academicYears;
  const c = schema.schoolClasses;
  const sec = schema.schoolSections;
  const a = schema.enrollmentBatchAssignments;
  const b = schema.coachingBatches;
  const co = schema.coachingCourses;
  const br = schema.branches;
  const branch = and(eq(br.tenantId, e.tenantId), eq(br.id, e.branchId));
  const scope = context.branchScope;
  const current = and(
    eq(e.tenantId, context.tenantId),
    inArray(e.studentId, studentIds),
    eq(e.status, "active"),
    scope.kind === "all"
      ? undefined
      : scope.branchIds.size === 0
        ? sql`false`
        : inArray(e.branchId, [...scope.branchIds]),
  );
  const [classes, batches] = await Promise.all([
    // An enrollment can have a place in two years at once: take the latest year that has begun.
    db
      .selectDistinctOn([e.id], {
        studentId: e.studentId,
        id: sec.id,
        branchName: br.name,
        label: sql<string>`${c.name} || ' ' || ${sec.name}`,
        sortOrder: c.sortOrder,
      })
      .from(e)
      .innerJoin(br, branch)
      .innerJoin(
        p,
        and(
          eq(p.tenantId, e.tenantId),
          eq(p.enrollmentId, e.id),
          isNull(p.endedAt),
        ),
      )
      .innerJoin(y, and(eq(y.tenantId, p.tenantId), eq(y.id, p.academicYearId)))
      .innerJoin(c, and(eq(c.tenantId, p.tenantId), eq(c.id, p.classId)))
      .innerJoin(
        sec,
        and(eq(sec.tenantId, p.tenantId), eq(sec.id, p.sectionId)),
      )
      .where(current)
      .orderBy(
        e.id,
        desc(sql`${y.startsOn} <= current_date`),
        desc(y.startsOn),
      ),
    db
      .select({
        studentId: e.studentId,
        id: b.id,
        branchName: br.name,
        label: sql<string>`${co.name} || ' – ' || ${b.name}`,
      })
      .from(e)
      .innerJoin(br, branch)
      .innerJoin(
        a,
        and(
          eq(a.tenantId, e.tenantId),
          eq(a.enrollmentId, e.id),
          isNull(a.endedAt),
        ),
      )
      .innerJoin(b, and(eq(b.tenantId, a.tenantId), eq(b.id, a.batchId)))
      .innerJoin(co, and(eq(co.tenantId, b.tenantId), eq(co.id, b.courseId)))
      .where(current)
      .orderBy(asc(co.name), asc(b.name)),
  ]);
  return [
    ...classes.sort(
      (x, z) =>
        x.sortOrder - z.sortOrder || compareClassNames(x.label, z.label),
    ),
    ...batches,
  ];
}
