import { sql, type SQL } from "drizzle-orm";
import type { Database } from "@/lib/db";
import type {
  DeliveryStatus,
  NotificationChannel,
  NotificationEvent,
} from "@/lib/db/schema/notifications";
import {
  assertCan,
  type AccessContext,
} from "@/modules/identity-access/policy";

/**
 * Delivery history (Phase 26B, ADR-0033): every message to a guardian, newest first, with failures and retries, for
 * staff with `messages.read`. A branch-limited person sees only messages about payments and invoices in their
 * branches. Names only: never a phone number, an email address or the message text.
 */
export type HistoryFilter = "all" | "problems";

export type HistoryRow = {
  id: string;
  createdAt: Date;
  event: NotificationEvent;
  channel: NotificationChannel;
  guardianName: string;
  status: DeliveryStatus;
  errorCode: string | null;
  attempts: number;
  jobStatus: string;
  jobNextRunAt: Date;
  resourceType: string;
  resourceId: string;
};

export async function listDeliveryHistory(
  db: Database,
  context: AccessContext,
  options: { filter?: HistoryFilter; limit?: number } = {},
): Promise<HistoryRow[]> {
  assertCan(context, "messages.read");
  const scope = context.branchScope;
  const branches: SQL =
    scope.kind === "all"
      ? sql`true`
      : scope.branchIds.size === 0
        ? sql`false`
        : sql`coalesce(p.branch_id, fi.branch_id) in (${sql.join(
            [...scope.branchIds].map((id) => sql`${id}::uuid`),
            sql`, `,
          )})`;
  const problems =
    options.filter === "problems"
      ? sql`and d.status in ('failed', 'retry_scheduled')`
      : sql``;
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);
  const result = await db.execute<{
    id: string;
    created_at: string;
    event: NotificationEvent;
    channel: NotificationChannel;
    guardian_name: string;
    status: DeliveryStatus;
    error_code: string | null;
    attempts: number;
    job_status: string;
    job_next_run_at: string;
    resource_type: string;
    resource_id: string;
  }>(sql`
    select d.id, d.created_at, d.event, d.channel, g.full_name as guardian_name, d.status, d.error_code, d.attempts,
      j.status as job_status, j.next_run_at as job_next_run_at, d.resource_type, d.resource_id
    from notification_deliveries d
    join guardians g on g.tenant_id = d.tenant_id and g.id = d.guardian_id
    join notification_jobs j on j.tenant_id = d.tenant_id and j.id = d.job_id
    left join payments p on d.resource_type = 'payment' and p.tenant_id = d.tenant_id and p.id = d.resource_id
    left join fee_invoices fi on d.resource_type = 'fee_invoice' and fi.tenant_id = d.tenant_id and fi.id = d.resource_id
    where d.tenant_id = ${context.tenantId} ${problems} and ${branches}
    order by d.created_at desc, d.id
    limit ${limit}`);
  return result.rows.map((r) => ({
    id: r.id,
    createdAt: new Date(r.created_at),
    event: r.event,
    channel: r.channel,
    guardianName: r.guardian_name,
    status: r.status,
    errorCode: r.error_code,
    attempts: Number(r.attempts),
    jobStatus: r.job_status,
    jobNextRunAt: new Date(r.job_next_run_at),
    resourceType: r.resource_type,
    resourceId: r.resource_id,
  }));
}

/** Jobs that never reached a guardian (no recipient, payment reversed, ...), newest first: the other kind of failure. */
export async function listFailedJobs(
  db: Database,
  context: AccessContext,
  limit = 50,
) {
  assertCan(context, "messages.read");
  const scope = context.branchScope;
  const branches: SQL =
    scope.kind === "all"
      ? sql`true`
      : scope.branchIds.size === 0
        ? sql`false`
        : sql`coalesce(p.branch_id, fi.branch_id) in (${sql.join(
            [...scope.branchIds].map((id) => sql`${id}::uuid`),
            sql`, `,
          )})`;
  const result = await db.execute<{
    id: string;
    event: NotificationEvent;
    channel: NotificationChannel;
    last_error_code: string | null;
    finished_at: string;
    resource_type: string;
    resource_id: string;
  }>(sql`
    select j.id, j.event, j.channel, j.last_error_code, j.finished_at, j.resource_type, j.resource_id
    from notification_jobs j
    left join payments p on j.resource_type = 'payment' and p.tenant_id = j.tenant_id and p.id = j.resource_id
    left join fee_invoices fi on j.resource_type = 'fee_invoice' and fi.tenant_id = j.tenant_id and fi.id = j.resource_id
    where j.tenant_id = ${context.tenantId} and j.status = 'failed'
      and not exists (select 1 from notification_deliveries d where d.tenant_id = j.tenant_id and d.job_id = j.id)
      and ${branches}
    order by j.finished_at desc
    limit ${Math.min(Math.max(limit, 1), 200)}`);
  return result.rows.map((r) => ({
    id: r.id,
    event: r.event,
    channel: r.channel,
    errorCode: r.last_error_code,
    finishedAt: new Date(r.finished_at),
    resourceType: r.resource_type,
    resourceId: r.resource_id,
  }));
}
