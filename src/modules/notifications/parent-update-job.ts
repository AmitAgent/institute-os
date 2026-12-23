import { sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import type {
  ParentUpdateLanguage,
  ParentUpdateType,
} from "@/lib/db/schema/parent-updates";
import type { JobHandler, JobOutcome } from "@/jobs/runner";
import { parentUpdateText } from "@/modules/education/parent-update-rules";
import { deliver, type Providers } from "./deliver";

/**
 * Sends one confirmed parent update to ONE guardian (Phase 73, ADR-0078). Runs in the job runner. At send time the
 * owner's switch and the type must still be on, the update still confirmed (not withdrawn) and the guardian not opted
 * out of the type; `deliver` checks the link, consent, opt-outs and quiet hours again.
 */
export function parentUpdateHandler(
  providers: Providers,
  now: () => Date = () => new Date(),
): JobHandler {
  return async (db: Database, job): Promise<JobOutcome> => {
    if (job.resourceType !== "parent_communication_record")
      return { kind: "give_up", code: "bad_resource" };
    const rows = await db.execute<{
      student_id: string;
      guardian_id: string;
      type: ParentUpdateType;
      status: string;
      body: string;
      how_to_help: string;
      child: string;
      institute_name: string;
      on: boolean;
      type_on: boolean;
      language: ParentUpdateLanguage | null;
      opted_out: boolean;
    }>(sql`
      select r.student_id, r.guardian_id, r.type, u.status, u.body, u.how_to_help, s.full_name as child,
        t.name as institute_name,
        coalesce((select f.enabled from institute_feature_flags f
          where f.tenant_id = r.tenant_id and f.key = 'education.parent_updates'), false) as on,
        coalesce(ps.enabled, false) as type_on, ps.language,
        exists (select 1 from parent_update_opt_outs o where o.tenant_id = r.tenant_id
          and o.guardian_id = r.guardian_id and o.type = r.type) as opted_out
      from parent_communication_records r
      join parent_updates u on u.tenant_id = r.tenant_id and u.id = r.update_id
      join students s on s.tenant_id = r.tenant_id and s.id = r.student_id
      join tenants t on t.id = r.tenant_id
      left join parent_update_settings ps on ps.tenant_id = r.tenant_id and ps.type = r.type
      where r.tenant_id = ${job.tenantId} and r.id = ${job.resourceId}`);
    const r = rows.rows[0];
    if (!r || job.event !== "parent_update")
      return { kind: "give_up", code: "notification_missing" };
    if (!r.on || !r.type_on) return { kind: "give_up", code: "switched_off" };
    if (r.status !== "confirmed") return { kind: "give_up", code: "withdrawn" };
    if (r.opted_out) return { kind: "give_up", code: "type_opted_out" };
    const words = parentUpdateText({
      type: r.type,
      language: r.language ?? "both",
      child: r.child,
      body: r.body,
      howToHelp: r.how_to_help,
      institute: r.institute_name,
    });
    return deliver(db, job, {
      providers,
      studentId: r.student_id,
      guardianId: r.guardian_id,
      at: now(),
      content: {
        parameters: [r.child, words.summary, r.institute_name],
        subject: `An update about ${r.child}`,
        text: words.text,
      },
    });
  };
}
