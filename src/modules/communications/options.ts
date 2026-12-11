import { and, asc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { schema, type Database } from "@/lib/db";
import {
  assertCan,
  hasAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";

export type Choice = { value: string; label: string };

export type AudienceOptions = {
  /** The whole institute, programs and named guardians need all-branch access. */
  wide: boolean;
  branches: Choice[];
  programs: Choice[];
  classes: Choice[];
  sections: Choice[];
  batches: Choice[];
  guardians: Choice[];
};

const LIMIT = 500;

/**
 * What the notice form may offer this person: open (not archived) branches, classes, sections and batches in their
 * branches; programs and guardians with a verified, active link only for all-branch staff. Needs `notices.manage`.
 * The services check every chosen audience again.
 */
export async function listNoticeAudienceOptions(
  db: Database,
  context: AccessContext,
): Promise<AudienceOptions> {
  assertCan(context, "notices.manage");
  const t = context.tenantId;
  const wide = hasAllBranches(context);
  const scope = context.branchScope;
  const inBranches = (column: AnyPgColumn): SQL | undefined =>
    scope.kind === "all"
      ? undefined
      : scope.branchIds.size === 0
        ? sql`false`
        : inArray(column, [...scope.branchIds]);
  const br = schema.branches;
  const branches = await db
    .select({ value: br.id, label: br.name })
    .from(br)
    .where(and(eq(br.tenantId, t), isNull(br.archivedAt), inBranches(br.id)))
    .orderBy(asc(br.name))
    .limit(LIMIT);
  const p = schema.programs;
  const programs = wide
    ? await db
        .select({ value: p.id, label: p.name })
        .from(p)
        .where(and(eq(p.tenantId, t), isNull(p.archivedAt)))
        .orderBy(asc(p.name))
        .limit(LIMIT)
    : [];
  const c = schema.schoolClasses;
  const classRows = await db
    .select({ value: c.id, name: c.name, branch: br.name })
    .from(c)
    .innerJoin(br, and(eq(br.tenantId, c.tenantId), eq(br.id, c.branchId)))
    .where(and(eq(c.tenantId, t), isNull(c.archivedAt), inBranches(c.branchId)))
    .orderBy(asc(br.name), asc(c.sortOrder), asc(c.name))
    .limit(LIMIT);
  const s = schema.schoolSections;
  const y = schema.academicYears;
  const sectionRows = await db
    .select({
      value: s.id,
      name: s.name,
      cls: c.name,
      year: y.name,
      branch: br.name,
    })
    .from(s)
    .innerJoin(c, and(eq(c.tenantId, s.tenantId), eq(c.id, s.classId)))
    .innerJoin(y, and(eq(y.tenantId, s.tenantId), eq(y.id, s.academicYearId)))
    .innerJoin(br, and(eq(br.tenantId, s.tenantId), eq(br.id, s.branchId)))
    .where(
      and(
        eq(s.tenantId, t),
        isNull(s.archivedAt),
        isNull(c.archivedAt),
        isNull(y.archivedAt),
        inBranches(s.branchId),
      ),
    )
    .orderBy(asc(br.name), asc(y.startsOn), asc(c.sortOrder), asc(s.name))
    .limit(LIMIT);
  const b = schema.coachingBatches;
  const course = schema.coachingCourses;
  const batchRows = await db
    .select({ value: b.id, name: b.name, course: course.name, branch: br.name })
    .from(b)
    .innerJoin(
      course,
      and(eq(course.tenantId, b.tenantId), eq(course.id, b.courseId)),
    )
    .innerJoin(
      br,
      and(eq(br.tenantId, course.tenantId), eq(br.id, course.branchId)),
    )
    .where(
      and(
        eq(b.tenantId, t),
        isNull(b.archivedAt),
        isNull(course.archivedAt),
        inBranches(course.branchId),
      ),
    )
    .orderBy(asc(br.name), asc(course.name), asc(b.name))
    .limit(LIMIT);
  const g = schema.guardians;
  const links = schema.studentGuardians;
  const guardians = wide
    ? await db
        .selectDistinct({ value: g.id, label: g.fullName })
        .from(g)
        .innerJoin(
          links,
          and(eq(links.tenantId, g.tenantId), eq(links.guardianId, g.id)),
        )
        .where(
          and(
            eq(g.tenantId, t),
            eq(links.verificationStatus, "verified"),
            eq(links.accessStatus, "active"),
          ),
        )
        .orderBy(asc(g.fullName), asc(g.id))
        .limit(LIMIT)
    : [];
  return {
    wide,
    branches,
    programs,
    classes: classRows.map((r) => ({
      value: r.value,
      label: `${r.name} (${r.branch})`,
    })),
    sections: sectionRows.map((r) => ({
      value: r.value,
      label: `${r.cls} ${r.name} ${r.year} (${r.branch})`,
    })),
    batches: batchRows.map((r) => ({
      value: r.value,
      label: `${r.course} – ${r.name} (${r.branch})`,
    })),
    guardians,
  };
}
