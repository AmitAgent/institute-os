import { sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { HeartbeatKey } from "@/lib/db/schema/operations";
import type { DbExecutor } from "@/modules/audit";
import {
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";

/**
 * Monitoring (Phase 58, ADR-0063). Background processes leave a heartbeat; `checkSystemHealth` turns heartbeats,
 * the notification queue and render leases into alerts for the provider (`npm run ops:check`, cron mails on a
 * non-zero exit) and `getInstituteHealth` shows an owner their own institute's queue. Counts only: no message, no
 * name, no phone number ever leaves these functions.
 */
const hb = schema.opsHeartbeats;

/** Limits that raise an alert. Minutes unless named otherwise. */
export const HEALTH_LIMITS = {
  /** The cron runner is called every few minutes; a quarter of an hour of silence means it stopped. */
  cronSilentMinutes: 15,
  /** The render worker polls every few seconds while it runs. */
  workerSilentMinutes: 30,
  /** A queued message that is this late is stuck, not waiting. */
  overdueJobMinutes: 30,
  /** More overdue jobs than this is a backlog even when each one is young. */
  queueDepth: 50,
} as const;

/** Records that a background process ran now. Never throws: a monitoring write must not break the work itself. */
export async function recordHeartbeat(
  db: DbExecutor,
  key: HeartbeatKey,
  detail: Record<string, number> = {},
): Promise<void> {
  try {
    await db
      .insert(hb)
      .values({ key, lastSeenAt: new Date(), detail })
      .onConflictDoUpdate({
        target: hb.key,
        set: {
          lastSeenAt: new Date(),
          runs: sql`${hb.runs} + 1`,
          detail,
        },
      });
  } catch {
    // Deliberately ignored: the next run records it again, and `ops:check` reports silence.
  }
}

export type HealthAlert = {
  code:
    | "cron_silent"
    | "worker_silent"
    | "jobs_overdue"
    | "queue_backlog"
    | "jobs_failed"
    | "render_lease_expired";
  message: string;
  count?: number;
};

export type SystemHealth = {
  checkedAt: Date;
  heartbeats: {
    key: string;
    lastSeenAt: Date | null;
    minutesAgo: number | null;
  }[];
  queue: {
    overdue: number;
    oldestOverdueMinutes: number | null;
    failedLast24h: number;
    renderQueued: number;
    renderLeaseExpired: number;
  };
  alerts: HealthAlert[];
};

const minutesSince = (at: Date | null, now: Date) =>
  at ? Math.floor((now.getTime() - at.getTime()) / 60_000) : null;

type QueueCounts = SystemHealth["queue"];

async function queueCounts(
  db: Database,
  tenantId: string | null,
): Promise<QueueCounts> {
  const scope = (column: string) =>
    tenantId ? sql`${sql.raw(column)} = ${tenantId}::uuid` : sql`true`;
  const result = await db.execute<{
    overdue: string;
    oldest: string | null;
    failed: string;
    render_queued: string;
    render_expired: string;
  }>(sql`
    select
      (select count(*) from notification_jobs j where ${scope("j.tenant_id")}
        and j.status = 'queued' and j.next_run_at < now() - make_interval(mins => ${HEALTH_LIMITS.overdueJobMinutes}))::text as overdue,
      (select floor(extract(epoch from now() - min(j.next_run_at)) / 60)::text from notification_jobs j
        where ${scope("j.tenant_id")} and j.status = 'queued'
          and j.next_run_at < now() - make_interval(mins => ${HEALTH_LIMITS.overdueJobMinutes})) as oldest,
      (select count(*) from notification_jobs j where ${scope("j.tenant_id")}
        and j.status = 'failed' and j.finished_at >= now() - interval '24 hours')::text as failed,
      (select count(*) from carryon_promo_versions r where ${scope("r.tenant_id")} and r.render_state = 'queued')::text as render_queued,
      (select count(*) from carryon_promo_versions r where ${scope("r.tenant_id")}
        and r.render_state = 'claimed' and r.lease_expires_at < now())::text as render_expired`);
  const row = result.rows[0]!;
  return {
    overdue: Number(row.overdue),
    oldestOverdueMinutes: row.oldest === null ? null : Number(row.oldest),
    failedLast24h: Number(row.failed),
    renderQueued: Number(row.render_queued),
    renderLeaseExpired: Number(row.render_expired),
  };
}

function queueAlerts(queue: QueueCounts): HealthAlert[] {
  const alerts: HealthAlert[] = [];
  if (queue.overdue > HEALTH_LIMITS.queueDepth)
    alerts.push({
      code: "queue_backlog",
      message: `${queue.overdue} messages are waiting longer than they should. Check that background jobs run.`,
      count: queue.overdue,
    });
  else if (queue.overdue > 0)
    alerts.push({
      code: "jobs_overdue",
      message: `${queue.overdue} messages are more than ${HEALTH_LIMITS.overdueJobMinutes} minutes late.`,
      count: queue.overdue,
    });
  if (queue.failedLast24h > 0)
    alerts.push({
      code: "jobs_failed",
      message: `${queue.failedLast24h} messages failed for good in the last 24 hours. See message history.`,
      count: queue.failedLast24h,
    });
  if (queue.renderLeaseExpired > 0)
    alerts.push({
      code: "render_lease_expired",
      message: `${queue.renderLeaseExpired} video renders were claimed and abandoned by the worker.`,
      count: queue.renderLeaseExpired,
    });
  return alerts;
}

/** The whole server, for the provider (no signed-in member; used by `scripts/ops-check.ts`). */
export async function checkSystemHealth(
  db: Database,
  now = new Date(),
): Promise<SystemHealth> {
  const beats = new Map(
    (await db.select().from(hb)).map((r) => [r.key, r.lastSeenAt]),
  );
  const heartbeats = (["cron.jobs", "worker.render"] as const).map((key) => {
    const at = beats.get(key) ?? null;
    return { key, lastSeenAt: at, minutesAgo: minutesSince(at, now) };
  });
  const queue = await queueCounts(db, null);
  const alerts: HealthAlert[] = [];
  const cron = heartbeats[0]!;
  if (
    cron.minutesAgo === null ||
    cron.minutesAgo > HEALTH_LIMITS.cronSilentMinutes
  )
    alerts.push({
      code: "cron_silent",
      message:
        cron.minutesAgo === null
          ? "Background jobs have never run on this server. Set up the cron call to /api/cron/jobs."
          : `Background jobs last ran ${cron.minutesAgo} minutes ago.`,
    });
  const worker = heartbeats[1]!;
  if (
    queue.renderQueued > 0 &&
    (worker.minutesAgo === null ||
      worker.minutesAgo > HEALTH_LIMITS.workerSilentMinutes)
  )
    alerts.push({
      code: "worker_silent",
      message: `${queue.renderQueued} video renders wait, and the render worker has not asked for work ${
        worker.minutesAgo === null ? "yet" : `for ${worker.minutesAgo} minutes`
      }.`,
      count: queue.renderQueued,
    });
  alerts.push(...queueAlerts(queue));
  return { checkedAt: now, heartbeats, queue, alerts };
}

export type InstituteHealth = {
  backgroundLastRunMinutesAgo: number | null;
  queue: QueueCounts;
  alerts: HealthAlert[];
};

/** The owner's view of their own institute: its queue, and whether background jobs run (`features.manage`). */
export async function getInstituteHealth(
  db: Database,
  context: AccessContext,
  now = new Date(),
): Promise<InstituteHealth> {
  assertCanAcrossAllBranches(context, "features.manage");
  const [cron] = await db
    .select({ at: hb.lastSeenAt })
    .from(hb)
    .where(sql`${hb.key} = 'cron.jobs'`);
  const minutesAgo = minutesSince(cron?.at ?? null, now);
  const queue = await queueCounts(db, context.tenantId);
  const alerts = queueAlerts(queue);
  if (minutesAgo === null || minutesAgo > HEALTH_LIMITS.cronSilentMinutes)
    alerts.unshift({
      code: "cron_silent",
      message:
        "Background jobs (messages, reminders) are not running right now. Institute OS support has been alerted.",
    });
  return { backgroundLastRunMinutesAgo: minutesAgo, queue, alerts };
}
