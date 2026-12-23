import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import type {
  NotificationChannel,
  NotificationEvent,
} from "@/lib/db/schema/notifications";
import type { DbExecutor } from "@/modules/audit";

/**
 * Background jobs on PostgreSQL (Phase 25A.1, ADR-0032).
 *
 * - `enqueueJob` inserts once per (institute, event, channel, idempotency key).
 * - `claimJobs` takes due jobs with `FOR UPDATE SKIP LOCKED`, so two runners never take one job; a job whose runner
 *   died (lease older than LEASE_MINUTES) is due again.
 * - `runJobs` runs a bounded batch: at most `limit` jobs and `budgetMs` of time. Every outcome is written only if this
 *   runner still holds the job (fenced by its worker id).
 */
export const BACKOFF_MINUTES = [1, 5, 30, 120, 720] as const;
export const LEASE_MINUTES = 10;

/** Minutes to wait before the next try, after `attempts` tries have failed (1-based). */
export function backoffMinutes(attempts: number): number {
  const i = Math.max(1, attempts) - 1;
  return BACKOFF_MINUTES[Math.min(i, BACKOFF_MINUTES.length - 1)]!;
}

export type ClaimedJob = {
  id: string;
  tenantId: string;
  event: NotificationEvent;
  channel: NotificationChannel;
  resourceType: string;
  resourceId: string;
  attempts: number;
  maxAttempts: number;
};

export type JobOutcome =
  | { kind: "done" }
  /** Something a later try may fix: backoff, or failed after the last attempt. */
  | { kind: "retry"; code: string }
  /** Not now (quiet hours): run again at `until` without spending an attempt. */
  | { kind: "defer"; until: Date }
  /** Nothing a retry would fix. */
  | { kind: "give_up"; code: string };

export type JobHandler = (db: Database, job: ClaimedJob) => Promise<JobOutcome>;
export type JobHandlers = Partial<
  Record<`${NotificationEvent}.${NotificationChannel}`, JobHandler>
>;

export type EnqueueInput = {
  tenantId: string;
  event: NotificationEvent;
  channel: NotificationChannel;
  resourceType: string;
  resourceId: string;
  idempotencyKey: string;
  createdByUserId?: string | null;
  runAt?: Date;
};

/**
 * Due "now" is truncated to the millisecond: the column keeps milliseconds and would round now() up by as much as
 * 0.5 ms, so a runner claiming straight after would not yet see the job as due.
 */
export async function enqueueJob(
  db: DbExecutor,
  input: EnqueueInput,
): Promise<{ id: string; created: boolean }> {
  const result = await db.execute<{ id: string }>(sql`
    insert into notification_jobs
      (tenant_id, event, channel, resource_type, resource_id, idempotency_key, created_by_user_id, next_run_at)
    values (${input.tenantId}, ${input.event}, ${input.channel}, ${input.resourceType}, ${input.resourceId},
      ${input.idempotencyKey}, ${input.createdByUserId ?? null}, ${input.runAt ? sql`${input.runAt.toISOString()}::timestamptz` : sql`date_trunc('milliseconds', now())`})
    on conflict (tenant_id, event, channel, idempotency_key) do nothing
    returning id`);
  if (result.rows[0]) return { id: result.rows[0].id, created: true };
  const existing = await db.execute<{ id: string }>(sql`
    select id from notification_jobs where tenant_id = ${input.tenantId} and event = ${input.event}
      and channel = ${input.channel} and idempotency_key = ${input.idempotencyKey}`);
  return { id: existing.rows[0]!.id, created: false };
}

type JobDbRow = {
  id: string;
  tenant_id: string;
  event: NotificationEvent;
  channel: NotificationChannel;
  resource_type: string;
  resource_id: string;
  attempts: number;
  max_attempts: number;
};

/**
 * Claims up to `limit` due jobs for `workerId`, counting the attempt now (so a crash mid-run still counts). Jobs whose
 * lease expired with no attempts left are marked failed (`lease_expired`) instead of being claimed again.
 */
export async function claimJobs(
  db: Database,
  workerId: string,
  limit: number,
): Promise<ClaimedJob[]> {
  await db.execute(sql`
    update notification_jobs set status = 'failed', locked_at = null, locked_by = null, finished_at = now(),
      last_error_code = 'lease_expired'
    where status = 'running' and locked_at < now() - make_interval(mins => ${LEASE_MINUTES})
      and attempts >= max_attempts`);
  const result = await db.execute<JobDbRow>(sql`
    update notification_jobs j set status = 'running', locked_at = now(), locked_by = ${workerId},
      attempts = j.attempts + 1
    where j.id in (
      select id from notification_jobs
      where ((status = 'queued' and next_run_at <= now())
          or (status = 'running' and locked_at < now() - make_interval(mins => ${LEASE_MINUTES})))
        and attempts < max_attempts
      order by next_run_at
      limit ${limit}
      for update skip locked)
    returning j.id, j.tenant_id, j.event, j.channel, j.resource_type, j.resource_id, j.attempts, j.max_attempts`);
  return result.rows.map((r) => ({
    id: r.id,
    tenantId: r.tenant_id,
    event: r.event,
    channel: r.channel,
    resourceType: r.resource_type,
    resourceId: r.resource_id,
    attempts: r.attempts,
    maxAttempts: r.max_attempts,
  }));
}

/** Writes a job's outcome, only if `workerId` still holds it. Returns whether it did. */
export async function finishJob(
  db: Database,
  job: ClaimedJob,
  workerId: string,
  outcome: JobOutcome,
): Promise<boolean> {
  const held = sql`id = ${job.id} and status = 'running' and locked_by = ${workerId}`;
  const free = sql`locked_at = null, locked_by = null`;
  let result;
  if (outcome.kind === "done") {
    result =
      await db.execute(sql`update notification_jobs set status = 'succeeded', ${free},
      finished_at = now(), last_error_code = null where ${held}`);
  } else if (outcome.kind === "defer") {
    result =
      await db.execute(sql`update notification_jobs set status = 'queued', ${free},
      attempts = attempts - 1, next_run_at = ${outcome.until.toISOString()} where ${held}`);
  } else if (outcome.kind === "give_up" || job.attempts >= job.maxAttempts) {
    result =
      await db.execute(sql`update notification_jobs set status = 'failed', ${free},
      finished_at = now(), last_error_code = ${outcome.code} where ${held}`);
  } else {
    result =
      await db.execute(sql`update notification_jobs set status = 'queued', ${free},
      last_error_code = ${outcome.code},
      next_run_at = now() + make_interval(mins => ${backoffMinutes(job.attempts)}) where ${held}`);
  }
  return (result.rowCount ?? 0) > 0;
}

export type RunSummary = {
  claimed: number;
  succeeded: number;
  retried: number;
  failed: number;
  deferred: number;
  released: number;
};

/** Runs one bounded batch. Never throws for a job's failure; a handler that throws counts as `retry`. */
export async function runJobs(
  db: Database,
  handlers: JobHandlers,
  options: {
    limit?: number;
    budgetMs?: number;
    workerId?: string;
    clock?: () => number;
  } = {},
): Promise<RunSummary> {
  const workerId = options.workerId ?? `runner-${randomUUID()}`;
  const clock = options.clock ?? Date.now;
  const started = clock();
  const budget = options.budgetMs ?? 20_000;
  const jobs = await claimJobs(
    db,
    workerId,
    Math.min(Math.max(options.limit ?? 20, 1), 100),
  );
  const summary: RunSummary = {
    claimed: jobs.length,
    succeeded: 0,
    retried: 0,
    failed: 0,
    deferred: 0,
    released: 0,
  };
  for (const job of jobs) {
    if (clock() - started > budget) {
      // Out of time: hand the job back untouched (the attempt is not spent).
      await finishJob(db, job, workerId, { kind: "defer", until: new Date() });
      summary.released += 1;
      continue;
    }
    const handler = handlers[`${job.event}.${job.channel}`];
    let outcome: JobOutcome;
    if (!handler) outcome = { kind: "give_up", code: "no_handler" };
    else {
      try {
        outcome = await handler(db, job);
      } catch (error) {
        // Only the kind of error: never messages, which may carry a phone number or a body.
        console.error("[jobs] handler threw", {
          job: job.id,
          kind: error instanceof Error ? error.name : typeof error,
        });
        outcome = { kind: "retry", code: "handler_error" };
      }
    }
    await finishJob(db, job, workerId, outcome);
    if (outcome.kind === "done") summary.succeeded += 1;
    else if (outcome.kind === "defer") summary.deferred += 1;
    else if (outcome.kind === "give_up" || job.attempts >= job.maxAttempts)
      summary.failed += 1;
    else summary.retried += 1;
  }
  return summary;
}
