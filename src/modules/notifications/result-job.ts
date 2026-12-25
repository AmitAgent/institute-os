import { sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import type { JobHandler, JobOutcome } from "@/jobs/runner";
import {
  CLASS_TEST_SHARE_JOB,
  sendClassTestShareMessage,
} from "./class-test-share-job";
import { deliver, type Providers } from "./deliver";

/**
 * Sends one "result available" (or "corrected result available") message to ONE guardian (Phase 40, ADR-0048). Runs
 * in the job runner, never in the request. Reads the notification row, the publication, the student and the
 * examination; writes only the job's delivery. The message never carries marks, grade or rank.
 *
 * At send time the version must still be the current one: a withdrawn or superseded version is not announced
 * (`result_withdrawn`, `result_superseded`).
 */
export function resultHandler(
  providers: Providers,
  now: () => Date = () => new Date(),
): JobHandler {
  return async (db: Database, job): Promise<JobOutcome> => {
    // A class-test mark shared before approval uses the same two events (ADR-0089).
    if (job.resourceType === CLASS_TEST_SHARE_JOB)
      return sendClassTestShareMessage(db, job, providers, now());
    if (job.resourceType !== "result_notification")
      return { kind: "give_up", code: "bad_resource" };
    const rows = await db.execute<{
      event: string;
      student_id: string;
      guardian_id: string;
      batch_id: string;
      student_name: string;
      exam_name: string;
      institute_name: string;
      publication_status: string;
    }>(sql`
      select n.event, n.student_id, n.guardian_id, n.batch_id, s.full_name as student_name, e.name as exam_name,
        t.name as institute_name, p.status as publication_status
      from result_notification_deliveries n
      join result_publications p on p.tenant_id = n.tenant_id and p.id = n.publication_id
      join examinations e on e.tenant_id = p.tenant_id and e.id = p.examination_id
      join students s on s.tenant_id = n.tenant_id and s.id = n.student_id
      join tenants t on t.id = n.tenant_id
      where n.tenant_id = ${job.tenantId} and n.id = ${job.resourceId}`);
    const n = rows.rows[0];
    if (!n || n.event !== job.event)
      return { kind: "give_up", code: "notification_missing" };
    if (n.publication_status === "withdrawn")
      return { kind: "give_up", code: "result_withdrawn" };
    if (n.publication_status === "superseded")
      return { kind: "give_up", code: "result_superseded" };
    const corrected = n.event === "result_corrected";
    const hindi = corrected
      ? `${n.student_name} का ${n.exam_name} का संशोधित परिणाम अब उपलब्ध है। देखने के लिए Parent Portal में लॉगिन करें।`
      : `${n.student_name} का ${n.exam_name} परिणाम अब उपलब्ध है। विस्तृत परिणाम देखने के लिए Parent Portal में लॉगिन करें।`;
    const english = corrected
      ? `A corrected ${n.exam_name} result for ${n.student_name} is now available. Sign in to the Parent Portal (Results) to see it.`
      : `${n.student_name}'s ${n.exam_name} result is now available. Sign in to the Parent Portal (Results) to see the full result.`;
    const outcome = await deliver(db, job, {
      providers,
      studentId: n.student_id,
      guardianId: n.guardian_id,
      at: now(),
      content: {
        parameters: [n.student_name, n.exam_name, n.institute_name],
        subject: corrected
          ? `Corrected result available: ${n.student_name}`
          : `Result available: ${n.student_name}`,
        text: [hindi, english, `— ${n.institute_name}`].join("\n\n"),
      },
    });
    return outcome;
  };
}
