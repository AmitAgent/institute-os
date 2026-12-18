import { sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import type { JobHandler, JobOutcome } from "@/jobs/runner";
import { todayInTimezone } from "@/modules/academics-school/format";
import { deliver, type Providers } from "./deliver";

/**
 * Sends one "class cover" message to ONE guardian (Phase 50, ADR-0058). Runs in the job runner, never in the request.
 *
 * At send time the cover must still hold: a substitute ended (leave cancelled) or whose leave is no longer approved is
 * not announced (`cover_ended`), nor one whose last day has passed (`cover_over`). The message names the substitute,
 * never the absent teacher or the reason for the leave.
 */
const fmt = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  if (!y || !m || !d) return day;
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
};

export function coverHandler(
  providers: Providers,
  now: () => Date = () => new Date(),
): JobHandler {
  return async (db: Database, job): Promise<JobOutcome> => {
    if (job.resourceType !== "class_cover_notice")
      return { kind: "give_up", code: "bad_resource" };
    const rows = await db.execute<{
      student_id: string;
      guardian_id: string;
      student_name: string;
      substitute_name: string;
      class_name: string;
      starts_on: string;
      ends_on: string;
      live: boolean;
      timezone: string | null;
      institute_name: string;
    }>(sql`
      select n.student_id, n.guardian_id, s.full_name as student_name, st.full_name as substitute_name,
        trim(coalesce(c.name || ' ' || sec.name, b.name, '') || coalesce(' ' || subj.name, '')) as class_name,
        a.starts_on::text, a.ends_on::text,
        (a.ended_at is null and l.status = 'approved') as live,
        ts.timezone, t.name as institute_name
      from class_cover_notices n
      join teacher_assignments a on a.tenant_id = n.tenant_id and a.id = n.teacher_assignment_id
      join leave_requests l on l.tenant_id = a.tenant_id and l.id = a.leave_request_id
      join staff st on st.tenant_id = a.tenant_id and st.id = a.staff_id
      join students s on s.tenant_id = n.tenant_id and s.id = n.student_id
      join tenants t on t.id = n.tenant_id
      left join tenant_settings ts on ts.tenant_id = n.tenant_id
      left join school_sections sec on sec.tenant_id = a.tenant_id and sec.id = a.section_id
      left join school_classes c on c.tenant_id = sec.tenant_id and c.id = sec.class_id
      left join coaching_batches b on b.tenant_id = a.tenant_id and b.id = a.batch_id
      left join subjects subj on subj.tenant_id = a.tenant_id and subj.id = a.subject_id
      where n.tenant_id = ${job.tenantId} and n.id = ${job.resourceId}`);
    const n = rows.rows[0];
    if (!n || job.event !== "class_cover")
      return { kind: "give_up", code: "notification_missing" };
    if (!n.live) return { kind: "give_up", code: "cover_ended" };
    const at = now();
    const today = todayInTimezone(at, n.timezone ?? "UTC");
    if (n.ends_on < today) return { kind: "give_up", code: "cover_over" };
    const from = n.starts_on < today ? today : n.starts_on;
    const dates =
      from === n.ends_on ? fmt(from) : `${fmt(from)} – ${fmt(n.ends_on)}`;
    const hindi = `${n.student_name} की ${n.class_name} की कक्षा ${dates} को ${n.substitute_name} लेंगे।`;
    const english = `${n.substitute_name} will take ${n.student_name}'s ${n.class_name} class on ${dates}.`;
    return deliver(db, job, {
      providers,
      studentId: n.student_id,
      guardianId: n.guardian_id,
      at,
      content: {
        parameters: [
          n.student_name,
          n.class_name,
          dates,
          n.substitute_name,
          n.institute_name,
        ],
        subject: `Class cover: ${n.student_name}`,
        text: [hindi, english, `— ${n.institute_name}`].join("\n\n"),
      },
    });
  };
}
