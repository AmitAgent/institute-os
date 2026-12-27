import { compareClassNames } from "@/lib/text";
import { sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import type { StudentGroups } from "@/modules/learning/student";
import { institutionToday } from "@/modules/staff/assignments";

/**
 * Class changes for the next days (Phase 50, ADR-0058): published periods of a student's sections and batches that a
 * substitute takes because the usual teacher is on approved leave. Read live, so cancelling the leave or the
 * substitute removes the change at once. Never says why the teacher is away, and only covers that still count
 * (substitute not ended, leave approved).
 */
export type ClassChange = {
  day: string;
  weekday: number;
  startsAt: string;
  endsAt: string;
  groupName: string;
  subjectName: string | null;
  substituteName: string;
};

const DAYS_AHEAD = 7;

const isoWeekday = (day: string) => {
  const w = new Date(`${day}T00:00:00Z`).getUTCDay();
  return w === 0 ? 7 : w;
};
const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);

export async function classChangesForGroups(
  db: Database,
  tenantId: string,
  groups: StudentGroups,
  today?: string,
): Promise<ClassChange[]> {
  if (groups.sectionIds.length === 0 && groups.batchIds.length === 0) return [];
  const from = today ?? (await institutionToday(db, tenantId));
  const to = addDays(from, DAYS_AHEAD - 1);
  const ids = (list: string[]) =>
    list.length
      ? sql.join(
          list.map((id) => sql`${id}::uuid`),
          sql`, `,
        )
      : sql`null::uuid`;
  // One row per (substitute assignment, published slot of the absent teacher in that group and subject).
  const rows = await db.execute<{
    starts_on: string;
    ends_on: string;
    weekday: number;
    slot_starts: string;
    slot_ends: string;
    group_name: string;
    subject_name: string | null;
    substitute_name: string;
  }>(sql`
    select a.starts_on::text, a.ends_on::text, sl.weekday, sl.starts_at::text as slot_starts,
      sl.ends_at::text as slot_ends,
      coalesce(c.name || ' ' || sec.name, b.name, '') as group_name, subj.name as subject_name,
      st.full_name as substitute_name
    from teacher_assignments a
    join leave_requests l on l.tenant_id = a.tenant_id and l.id = a.leave_request_id and l.status = 'approved'
    join timetable_slots sl on sl.tenant_id = a.tenant_id and sl.status = 'published'
      and sl.staff_id = l.staff_id
      and sl.section_id is not distinct from a.section_id and sl.batch_id is not distinct from a.batch_id
      and sl.subject_id is not distinct from a.subject_id
    join staff st on st.tenant_id = a.tenant_id and st.id = a.staff_id
    left join school_sections sec on sec.tenant_id = a.tenant_id and sec.id = a.section_id
    left join school_classes c on c.tenant_id = sec.tenant_id and c.id = sec.class_id
    left join coaching_batches b on b.tenant_id = a.tenant_id and b.id = a.batch_id
    left join subjects subj on subj.tenant_id = a.tenant_id and subj.id = a.subject_id
    where a.tenant_id = ${tenantId} and a.kind = 'substitute' and a.ended_at is null
      and a.starts_on <= ${to}::date and a.ends_on >= ${from}::date
      and (a.section_id in (${ids(groups.sectionIds)}) or a.batch_id in (${ids(groups.batchIds)}))`);
  const out: ClassChange[] = [];
  for (let i = 0; i < DAYS_AHEAD; i += 1) {
    const day = addDays(from, i);
    const weekday = isoWeekday(day);
    for (const r of rows.rows) {
      if (r.weekday !== weekday || day < r.starts_on || day > r.ends_on)
        continue;
      out.push({
        day,
        weekday,
        startsAt: r.slot_starts.slice(0, 5),
        endsAt: r.slot_ends.slice(0, 5),
        groupName: r.group_name,
        subjectName: r.subject_name,
        substituteName: r.substitute_name,
      });
    }
  }
  return out.sort(
    (a, b) =>
      a.day.localeCompare(b.day) ||
      a.startsAt.localeCompare(b.startsAt) ||
      compareClassNames(a.groupName, b.groupName),
  );
}
