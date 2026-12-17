import { sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import type { AttendanceGroup } from "@/modules/attendance";
import type { AccessContext } from "@/modules/identity-access/policy";

/**
 * A class-and-section or batch named in a question (Phase 48), among the groups in the person's branches. Only names
 * are matched here; whether the person may see the group's data is decided by the service that reads it.
 */
export function normaliseGroupName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(class|section|sec|batch|grade|std)\b/g, "")
    .replace(/(कक्षा|सेक्शन|बैच)/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

export type NamedGroup = { group: AttendanceGroup; label: string };

export async function findGroupsByName(
  db: Database,
  context: AccessContext,
  name: string,
  today: string,
): Promise<NamedGroup[]> {
  const wanted = normaliseGroupName(name);
  if (!wanted) return [];
  const scope = context.branchScope;
  const branchFilter = (column: ReturnType<typeof sql>) =>
    scope.kind === "all"
      ? sql`true`
      : scope.branchIds.size === 0
        ? sql`false`
        : sql`${column} in (${sql.join(
            [...scope.branchIds].map((id) => sql`${id}::uuid`),
            sql`, `,
          )})`;
  const sections = await db.execute<{
    id: string;
    class_name: string;
    section_name: string;
    current: boolean;
  }>(sql`
    select sec.id, c.name as class_name, sec.name as section_name,
      (${today}::date between y.starts_on and y.ends_on) as current
    from school_sections sec
    join school_classes c on c.tenant_id = sec.tenant_id and c.id = sec.class_id
    join academic_years y on y.tenant_id = sec.tenant_id and y.id = sec.academic_year_id
    where sec.tenant_id = ${context.tenantId} and sec.archived_at is null and c.archived_at is null
      and ${branchFilter(sql`sec.branch_id`)}`);
  const batches = await db.execute<{
    id: string;
    course_name: string;
    batch_name: string;
  }>(sql`
    select b.id, co.name as course_name, b.name as batch_name
    from coaching_batches b
    join coaching_courses co on co.tenant_id = b.tenant_id and co.id = b.course_id
    where b.tenant_id = ${context.tenantId} and b.archived_at is null and co.archived_at is null
      and ${branchFilter(sql`co.branch_id`)}`);
  const found: (NamedGroup & { current: boolean })[] = [];
  for (const s of sections.rows)
    if (normaliseGroupName(`${s.class_name} ${s.section_name}`) === wanted)
      found.push({
        group: { sectionId: s.id },
        label: `${s.class_name} ${s.section_name}`,
        current: s.current,
      });
  for (const b of batches.rows)
    if (
      normaliseGroupName(b.batch_name) === wanted ||
      normaliseGroupName(`${b.course_name} ${b.batch_name}`) === wanted
    )
      found.push({
        group: { batchId: b.id },
        label: `${b.course_name} – ${b.batch_name}`,
        current: true,
      });
  // Sections of past years only when no current one matches.
  const current = found.filter((f) => f.current);
  return (current.length ? current : found).map(({ group, label }) => ({
    group,
    label,
  }));
}
