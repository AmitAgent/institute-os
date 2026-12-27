import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { schema } from "@/lib/db";
import type { DbExecutor } from "@/modules/audit";
import { todayInTimezone } from "@/modules/academics-school/format";

/**
 * The classes and batches a student list may name (Phase 104, ADR-0104): sections of ONE academic year and coaching
 * batches, without archived ones. The year is the one running today, else the next to begin, else the last one, so an
 * institute that prepares next year's classes early still gets its students into this year's.
 */
export type ImportGroup = {
  kind: "section" | "batch";
  id: string;
  /** How the template writes it: class and section. Different for every group of the institute. */
  label: string;
  branchId: string;
  branchProgramId: string;
  /** A section's class and year, or a batch's course. */
  classId: string | null;
  academicYearId: string | null;
  courseId: string | null;
  /** Seats still free in a batch; null when there is no limit. */
  free: number | null;
  /** Everything it may be called in a file, as `groupKey`s. */
  keys: Set<string>;
};

/** One key for the ways people write a class: 5-A, 5 a, Class 5 - A, and Class 5, Section A. */
export function groupKey(text: string): string {
  return text
    .normalize("NFC")
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((word) => word && !IGNORED_WORDS.has(word))
    .join("");
}
const IGNORED_WORDS = new Set(["class", "std", "section", "sec", "कक्षा"]);

export async function loadGroups(
  db: DbExecutor,
  tenantId: string,
  timeZone: string,
  now = new Date(),
): Promise<{ yearName: string | null; groups: ImportGroup[] }> {
  const today = todayInTimezone(now, timeZone);
  const yr = schema.academicYears;
  const years = await db
    .select({ id: yr.id, name: yr.name, from: yr.startsOn, to: yr.endsOn })
    .from(yr)
    .where(and(eq(yr.tenantId, tenantId), isNull(yr.archivedAt)))
    .orderBy(asc(yr.startsOn));
  const year =
    years.find((y) => y.from <= today && y.to >= today) ??
    years.find((y) => y.from > today) ??
    years.at(-1);

  const sec = schema.schoolSections;
  const cls = schema.schoolClasses;
  const bp = schema.branchPrograms;
  const br = schema.branches;
  const pr = schema.programs;
  const b = schema.coachingBatches;
  const c = schema.coachingCourses;
  const usablePair = and(
    isNull(bp.archivedAt),
    isNull(br.archivedAt),
    isNull(pr.archivedAt),
  );
  const sections = year
    ? await db
        .select({
          id: sec.id,
          name: sec.name,
          className: cls.name,
          classId: cls.id,
          branchId: sec.branchId,
          branchProgramId: sec.branchProgramId,
          branchName: br.name,
        })
        .from(sec)
        .innerJoin(
          cls,
          and(eq(cls.tenantId, sec.tenantId), eq(cls.id, sec.classId)),
        )
        .innerJoin(
          bp,
          and(eq(bp.tenantId, sec.tenantId), eq(bp.id, sec.branchProgramId)),
        )
        .innerJoin(
          br,
          and(eq(br.tenantId, bp.tenantId), eq(br.id, bp.branchId)),
        )
        .innerJoin(
          pr,
          and(eq(pr.tenantId, bp.tenantId), eq(pr.id, bp.programId)),
        )
        .where(
          and(
            eq(sec.tenantId, tenantId),
            eq(sec.academicYearId, year.id),
            isNull(sec.archivedAt),
            isNull(cls.archivedAt),
            eq(pr.academicModel, "school"),
            usablePair,
          ),
        )
        // The order of classes is kept for each branch.
        .orderBy(asc(br.name), asc(cls.sortOrder), asc(cls.name), asc(sec.name))
    : [];
  const batches = await db
    .select({
      id: b.id,
      name: b.name,
      courseName: c.name,
      courseId: c.id,
      branchId: c.branchId,
      branchProgramId: c.branchProgramId,
      branchName: br.name,
      free: sql<number | null>`${b.capacity} - (
        select count(*)::int from enrollment_batch_assignments a
        join student_enrollments e on e.tenant_id = a.tenant_id and e.id = a.enrollment_id
        where a.tenant_id = ${b.tenantId} and a.batch_id = ${b.id} and a.ended_at is null and e.status = 'active')`,
    })
    .from(b)
    .innerJoin(c, and(eq(c.tenantId, b.tenantId), eq(c.id, b.courseId)))
    .innerJoin(
      bp,
      and(eq(bp.tenantId, c.tenantId), eq(bp.id, c.branchProgramId)),
    )
    .innerJoin(br, and(eq(br.tenantId, bp.tenantId), eq(br.id, bp.branchId)))
    .innerJoin(pr, and(eq(pr.tenantId, bp.tenantId), eq(pr.id, bp.programId)))
    .where(
      and(
        eq(b.tenantId, tenantId),
        isNull(b.archivedAt),
        isNull(c.archivedAt),
        usablePair,
      ),
    )
    .orderBy(asc(c.name), asc(b.name), asc(br.name));

  /** Names from the shortest to the most exact; the label is the first that no other group has. */
  const named: {
    group: Omit<ImportGroup, "label" | "keys">;
    names: string[];
  }[] = [
    ...sections.map((s) => {
      const full = `${s.className} ${s.name}`;
      // The class alone is enough while it has one section.
      const only =
        sections.filter((other) => other.classId === s.classId).length === 1;
      return {
        group: {
          kind: "section" as const,
          id: s.id,
          branchId: s.branchId,
          branchProgramId: s.branchProgramId,
          classId: s.classId,
          academicYearId: year!.id,
          courseId: null,
          free: null,
        },
        names: [
          full,
          `${full} - ${s.branchName}`,
          ...(only ? [s.className, `${s.className} - ${s.branchName}`] : []),
        ],
      };
    }),
    ...batches.map((t) => ({
      group: {
        kind: "batch" as const,
        id: t.id,
        branchId: t.branchId,
        branchProgramId: t.branchProgramId,
        classId: null,
        academicYearId: null,
        courseId: t.courseId,
        free: t.free,
      },
      names: [
        t.name,
        `${t.courseName} ${t.name}`,
        `${t.name} - ${t.branchName}`,
        `${t.courseName} ${t.name} - ${t.branchName}`,
      ],
    })),
  ];
  const uses = new Map<string, number>();
  for (const { names } of named)
    for (const k of new Set(names.map(groupKey)))
      uses.set(k, (uses.get(k) ?? 0) + 1);
  return {
    yearName: year?.name ?? null,
    groups: named.map(({ group, names }) => ({
      ...group,
      label: names.find((n) => uses.get(groupKey(n)) === 1) ?? names[0]!,
      keys: new Set(names.map(groupKey)),
    })),
  };
}
