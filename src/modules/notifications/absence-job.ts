import { sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import type { JobHandler, JobOutcome } from "@/jobs/runner";
import { deliver, type Providers } from "./deliver";

/**
 * Sends one absence alert, or its correction, to ONE guardian (Phase 39, ADR-0047). Runs in the job runner, never in
 * the request. Reads the alert, the mark and the register; writes only the job's delivery.
 *
 * At send time the mark must still say what the message says: an absence corrected before the job runs is not sent
 * (`no_longer_absent`), and a correction message is not sent if the mark went back to absent.
 */
const fmt = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  if (!y || !m || !d) return day;
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
};

export function absenceHandler(
  providers: Providers,
  now: () => Date = () => new Date(),
): JobHandler {
  return async (db: Database, job): Promise<JobOutcome> => {
    if (job.resourceType !== "absence_alert")
      return { kind: "give_up", code: "bad_resource" };
    const rows = await db.execute<{
      event: string;
      student_id: string;
      guardian_id: string;
      student_name: string;
      mark: string;
      session_date: string;
      group_label: string;
      institute_name: string;
    }>(sql`
      select a.event, a.student_id, a.guardian_id, s.full_name as student_name, r.status as mark,
        ses.session_date::text, t.name as institute_name,
        coalesce(c.name || ' ' || sec.name, co.name || ' – ' || b.name, '') as group_label
      from absence_alerts a
      join students s on s.tenant_id = a.tenant_id and s.id = a.student_id
      join attendance_records r on r.tenant_id = a.tenant_id and r.id = a.record_id
      join attendance_sessions ses on ses.tenant_id = a.tenant_id and ses.id = a.session_id
      join tenants t on t.id = a.tenant_id
      left join school_sections sec on sec.tenant_id = ses.tenant_id and sec.id = ses.section_id
      left join school_classes c on c.tenant_id = sec.tenant_id and c.id = sec.class_id
      left join coaching_batches b on b.tenant_id = ses.tenant_id and b.id = ses.batch_id
      left join coaching_courses co on co.tenant_id = ses.tenant_id and co.id = ses.course_id
      where a.tenant_id = ${job.tenantId} and a.id = ${job.resourceId}`);
    const a = rows.rows[0];
    if (!a || a.event !== job.event)
      return { kind: "give_up", code: "alert_missing" };
    if (a.event === "absence" && a.mark !== "absent")
      return { kind: "give_up", code: "no_longer_absent" };
    if (a.event === "absence_corrected" && a.mark === "absent")
      return { kind: "give_up", code: "absent_again" };
    const day = fmt(a.session_date);
    const corrected = a.event === "absence_corrected";
    const english = corrected
      ? `Correction: ${a.student_name} was present in ${a.group_label} on ${day}. Please ignore the earlier absence message.`
      : `${a.student_name} was absent from ${a.group_label} on ${day}.`;
    const hindi = corrected
      ? `${a.student_name} ${day} को ${a.group_label} की कक्षा में उपस्थित थे। पहले भेजा गया अनुपस्थिति संदेश गलत था।`
      : `${a.student_name} आज ${day} को ${a.group_label} की कक्षा में अनुपस्थित रहे।`;
    return deliver(db, job, {
      providers,
      studentId: a.student_id,
      guardianId: a.guardian_id,
      at: now(),
      content: {
        parameters: [a.student_name, day, a.group_label, a.institute_name],
        subject: corrected
          ? `Attendance corrected: ${a.student_name}`
          : `Absent today: ${a.student_name}`,
        text: [hindi, english, `— ${a.institute_name}`].join("\n\n"),
      },
    });
  };
}
