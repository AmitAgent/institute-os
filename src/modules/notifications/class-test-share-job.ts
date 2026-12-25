import { sql } from "drizzle-orm";
import type { ClaimedJob, JobOutcome } from "@/jobs/runner";
import type { Database } from "@/lib/db";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import { deliver, type Providers } from "./deliver";

/** The resource type of a job that announces a shared class-test mark. */
export const CLASS_TEST_SHARE_JOB = "class_test_share_message";

/**
 * Tells ONE guardian that a class-test mark (or a corrected one) is in the parent portal (ADR-0089). Uses the `result`
 * and `result_corrected` events, so their templates, switches, opt-outs and quiet hours apply. Names the student, the
 * test and the subject; never the mark.
 *
 * At send time the version must still be the one parents see. A first message also needs the owner's switch still on; a
 * correction goes out regardless, because the parent has already seen the wrong mark.
 */
export async function sendClassTestShareMessage(
  db: Database,
  job: ClaimedJob,
  providers: Providers,
  at: Date,
): Promise<JobOutcome> {
  const rows = await db.execute<{
    event: string;
    guardian_id: string;
    student_id: string;
    student_name: string;
    exam_name: string;
    subject_name: string;
    institute_name: string;
    share_status: string;
    released: boolean;
    visible: boolean;
  }>(sql`
    select m.event, m.guardian_id, c.student_id, s.full_name as student_name, e.name as exam_name,
      u.name as subject_name, t.name as institute_name, c.status as share_status,
      exists (select 1 from result_publications r where r.tenant_id = c.tenant_id and r.examination_id = e.id
        and (r.section_id = ms.section_id or r.batch_id = ms.batch_id)) as released,
      exists (select 1 from result_publications r where r.tenant_id = c.tenant_id and r.examination_id = e.id
        and (r.section_id = ms.section_id or r.batch_id = ms.batch_id)
        and r.status in ('published', 'corrected')) as visible
    from class_test_share_messages m
    join class_test_shares c on c.tenant_id = m.tenant_id and c.id = m.share_id
    join mark_sheets ms on ms.tenant_id = c.tenant_id and ms.id = c.mark_sheet_id
    join examination_subjects p on p.tenant_id = c.tenant_id and p.id = c.examination_subject_id
    join examinations e on e.tenant_id = p.tenant_id and e.id = p.examination_id
    join subjects u on u.tenant_id = p.tenant_id and u.id = p.subject_id
    join students s on s.tenant_id = c.tenant_id and s.id = c.student_id
    join tenants t on t.id = m.tenant_id
    where m.tenant_id = ${job.tenantId} and m.id = ${job.resourceId}`);
  const n = rows.rows[0];
  if (!n || n.event !== job.event)
    return { kind: "give_up", code: "notification_missing" };
  if (n.share_status === "withdrawn" || (n.released && !n.visible))
    return { kind: "give_up", code: "result_withdrawn" };
  if (n.share_status === "superseded")
    return { kind: "give_up", code: "result_superseded" };
  const corrected = n.event === "result_corrected";
  if (
    !corrected &&
    !(await isFeatureEnabled(db, job.tenantId, "exams.class_test_share"))
  )
    return { kind: "give_up", code: "feature_off" };
  const test = `${n.exam_name} (${n.subject_name})`;
  const hindi = corrected
    ? `${n.student_name} का ${test} का संशोधित परिणाम अब उपलब्ध है। देखने के लिए Parent Portal में लॉगिन करें।`
    : `${n.student_name} का ${test} परिणाम अब उपलब्ध है। देखने के लिए Parent Portal में लॉगिन करें।`;
  const english = corrected
    ? `A corrected ${test} result for ${n.student_name} is now available. Sign in to the Parent Portal (Results) to see it.`
    : `${n.student_name}'s ${test} result is now available. Sign in to the Parent Portal (Results) to see it.`;
  return deliver(db, job, {
    providers,
    studentId: n.student_id,
    guardianId: n.guardian_id,
    at,
    content: {
      parameters: [n.student_name, test, n.institute_name],
      subject: corrected
        ? `Corrected result available: ${n.student_name}`
        : `Result available: ${n.student_name}`,
      text: [hindi, english, `— ${n.institute_name}`].join("\n\n"),
    },
  });
}
