import { isNotNull, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { z } from "zod";
import {
  MAX_FIRST_REMINDER_DAYS,
  NOTIFICATION_CHANNELS,
  REMINDER_INTERVALS,
  type ReminderInterval,
} from "@/lib/db/schema/notifications";
import {
  enqueueJob,
  type ClaimedJob,
  type JobHandler,
  type JobOutcome,
} from "@/jobs/runner";
import { writeAuditLog } from "@/modules/audit";
import { auditBase } from "@/modules/academics-school/shared";
import { formatDay } from "@/modules/finance/format";
import { formatPaise, type Paise } from "@/modules/finance/money";
import {
  assertCan,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { deliver, type Providers } from "./deliver";
import { loadInstituteSettings } from "./settings";

/**
 * Fee reminders (Phase 26B, ADR-0033): built, and OFF. Nothing is queued or sent until the owner approves the reminder
 * wording (`approveReminders`) AND turns reminders on for a channel. Even then the resolver checks the approval again at
 * send time, so withdrawing approval stops reminders already queued.
 *
 * How often is the owner's choice (Phase 110, ADR-0106): once a week, every two weeks or once a month for each unpaid
 * invoice and channel. An invoice paid, written off or cancelled in the meantime is skipped when its job runs.
 */
const ns = schema.notificationSettings;

/** Approves (or withdraws approval of) fee reminders (`messages.manage`). Audited. */
export async function setRemindersApproved(
  db: Database,
  context: AccessContext,
  approved: boolean,
): Promise<void> {
  assertCan(context, "messages.manage");
  await db.transaction(async (tx) => {
    const values = approved
      ? {
          remindersApprovedAt: new Date(),
          remindersApprovedByUserId: context.userId,
        }
      : { remindersApprovedAt: null, remindersApprovedByUserId: null };
    await tx
      .insert(ns)
      .values({
        tenantId: context.tenantId,
        updatedByUserId: context.userId,
        ...values,
      })
      .onConflictDoUpdate({
        target: ns.tenantId,
        set: {
          ...values,
          updatedByUserId: context.userId,
          updatedAt: new Date(),
        },
      });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: approved
        ? "notification_reminders.approved"
        : "notification_reminders.withdrawn",
      resourceType: "tenant",
      resourceId: context.tenantId,
    });
  });
}

const timingSchema = z.object({
  every: z.enum(REMINDER_INTERVALS),
  firstAfterDays: z.coerce
    .number({ error: "Enter a number of days from 1 to 60." })
    .int("Enter a number of days from 1 to 60.")
    .min(1, "Enter a number of days from 1 to 60.")
    .max(MAX_FIRST_REMINDER_DAYS, "Enter a number of days from 1 to 60."),
});

/** How often, and how long after the due date (Phase 110; `messages.manage`). Audited. Does not switch reminders on. */
export async function saveReminderTiming(
  db: Database,
  context: AccessContext,
  input: { every: string; firstAfterDays: number | string },
): Promise<void> {
  assertCan(context, "messages.manage");
  const data = timingSchema.parse(input);
  await db.transaction(async (tx) => {
    const before = await loadInstituteSettings(tx, context.tenantId);
    const values = {
      reminderEvery: data.every,
      reminderFirstAfterDays: data.firstAfterDays,
      updatedByUserId: context.userId,
    };
    await tx
      .insert(ns)
      .values({ tenantId: context.tenantId, ...values })
      .onConflictDoUpdate({
        target: ns.tenantId,
        set: { ...values, updatedAt: new Date() },
      });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "notification_reminders.timing_saved",
      resourceType: "tenant",
      resourceId: context.tenantId,
      previousValues: {
        every: before.reminderEvery,
        firstAfterDays: before.reminderFirstAfterDays,
      },
      newValues: data,
    });
  });
}

const INTERVAL: Record<ReminderInterval, string> = {
  week: "7 days",
  two_weeks: "14 days",
  month: "1 month",
};

/** SQL: what is still owed on invoice `i`: its items, less live payments and live write-offs. */
const OWED = sql`(
  (select coalesce(sum(it.amount_paise), 0) from fee_invoice_items it
     where it.tenant_id = i.tenant_id and it.invoice_id = i.id)
  - (select coalesce(sum(a.amount_paise), 0) from payment_allocations a
     where a.tenant_id = i.tenant_id and a.invoice_id = i.id
       and not exists (select 1 from payment_allocation_reversals ar
                       where ar.tenant_id = a.tenant_id and ar.allocation_id = a.id))
  - (select coalesce(sum(ad.amount_paise), 0) from fee_adjustments ad
     where ad.tenant_id = i.tenant_id and ad.invoice_id = i.id and ad.reversed_at is null))`;

/**
 * Queues reminder jobs for an institute's unpaid invoices (not cancelled). Does nothing unless reminders are approved and
 * on for a channel. The first goes the chosen number of days after the due date, the next ones a week, two weeks or a
 * month after the last one on that channel. Days are the institute's. Bounded per call: the ones already reminded are
 * left out by the query, so the next call goes on with the others. Returns how many jobs were created.
 */
export async function queueDueReminders(
  db: Database,
  tenantId: string,
  now: Date = new Date(),
  limit = 200,
): Promise<number> {
  const settings = await loadInstituteSettings(db, tenantId);
  if (!settings.remindersApprovedAt) return 0;
  const channels = NOTIFICATION_CHANNELS.filter(
    (c) => settings.switches.reminder[c],
  );
  let created = 0;
  for (const channel of channels) {
    // The key of a job holds its day. Jobs from before Phase 110 hold a week number: their day is when they were made.
    const due = await db.execute<{ id: string; today: string }>(sql`
      select i.id, d.today::text as today
      from fee_invoices i
      join tenant_settings ts on ts.tenant_id = i.tenant_id
      cross join lateral (select (${now.toISOString()}::timestamptz at time zone ts.timezone)::date as today) d
      where i.tenant_id = ${tenantId}
        and i.due_on + ${settings.reminderFirstAfterDays}::int <= d.today
        and not exists (select 1 from fee_invoice_cancellations c where c.tenant_id = i.tenant_id and c.invoice_id = i.id)
        and ${OWED} > 0
        and not exists (
          select 1 from notification_jobs j
          where j.tenant_id = i.tenant_id and j.event = 'reminder' and j.channel = ${channel}
            and j.resource_type = 'fee_invoice' and j.resource_id = i.id
            and (case when j.idempotency_key like '%:day:%' then split_part(j.idempotency_key, ':day:', 2)::date
                      else (j.created_at at time zone ts.timezone)::date end)
                + ${INTERVAL[settings.reminderEvery]}::interval > d.today)
      order by i.due_on, i.id
      limit ${limit}`);
    for (const { id, today } of due.rows) {
      const result = await enqueueJob(db, {
        tenantId,
        event: "reminder",
        channel,
        resourceType: "fee_invoice",
        resourceId: id,
        idempotencyKey: `invoice:${id}:day:${today}`,
      });
      if (result.created) created += 1;
    }
  }
  return created;
}

/** Runs `queueDueReminders` for every institute that approved reminders (called by the cron route). */
export async function queueRemindersForApprovedInstitutes(
  db: Database,
  now: Date = new Date(),
): Promise<number> {
  const tenants = await db
    .select({ tenantId: ns.tenantId })
    .from(ns)
    .where(isNotNull(ns.remindersApprovedAt));
  let total = 0;
  for (const { tenantId } of tenants)
    total += await queueDueReminders(db, tenantId, now);
  return total;
}

type Overdue = {
  studentId: string;
  studentName: string;
  invoiceNumber: string;
  dueOn: string;
  outstandingPaise: number;
  instituteName: string;
  cancelled: boolean;
};

async function loadInvoice(
  db: Database,
  job: ClaimedJob,
): Promise<Overdue | null> {
  const rows = await db.execute<{
    student_id: string;
    student_name: string;
    invoice_number: string;
    due_on: string;
    owed: string;
    institute_name: string;
    cancelled: boolean;
  }>(sql`
    select e.student_id, s.full_name as student_name, i.invoice_number, i.due_on::text, t.name as institute_name,
      ${OWED}::text as owed,
      exists (select 1 from fee_invoice_cancellations c where c.tenant_id = i.tenant_id and c.invoice_id = i.id)
        as cancelled
    from fee_invoices i
    join fee_accounts fa on fa.tenant_id = i.tenant_id and fa.id = i.fee_account_id
    join student_enrollments e on e.tenant_id = fa.tenant_id and e.id = fa.enrollment_id
    join students s on s.tenant_id = e.tenant_id and s.id = e.student_id
    join tenants t on t.id = i.tenant_id
    where i.tenant_id = ${job.tenantId} and i.id = ${job.resourceId}`);
  const row = rows.rows[0];
  if (!row) return null;
  return {
    studentId: row.student_id,
    studentName: row.student_name,
    invoiceNumber: row.invoice_number,
    dueOn: row.due_on,
    outstandingPaise: Number(row.owed),
    instituteName: row.institute_name,
    cancelled: row.cancelled,
  };
}

/** Sends one invoice's reminder on the job's channel, if it is still owed. */
export function reminderHandler(
  providers: Providers,
  now: () => Date = () => new Date(),
): JobHandler {
  return async (db, job): Promise<JobOutcome> => {
    if (job.resourceType !== "fee_invoice")
      return { kind: "give_up", code: "bad_resource" };
    const invoice = await loadInvoice(db, job);
    if (!invoice) return { kind: "give_up", code: "invoice_missing" };
    // Paid or cancelled since it was queued: nothing to remind about, and that is a success.
    if (invoice.cancelled || invoice.outstandingPaise <= 0)
      return { kind: "done" };
    const amount = formatPaise(invoice.outstandingPaise as Paise);
    const due = formatDay(invoice.dueOn);
    return deliver(db, job, {
      providers,
      studentId: invoice.studentId,
      at: now(),
      content: {
        parameters: [
          invoice.studentName,
          invoice.invoiceNumber,
          amount,
          due,
          invoice.instituteName,
        ],
        subject: `Fee reminder: ${invoice.invoiceNumber} from ${invoice.instituteName}`,
        text: [
          `${amount} is due for ${invoice.studentName} on invoice ${invoice.invoiceNumber} (due ${due}).`,
          "If you have already paid, please ignore this message. You can see the details in the parent portal.",
          invoice.instituteName,
        ].join("\n\n"),
      },
    });
  };
}

/** Whether reminders could be sent: shown on the settings screen. */
export async function remindersState(db: Database, tenantId: string) {
  const s = await loadInstituteSettings(db, tenantId);
  return {
    approvedAt: s.remindersApprovedAt,
    channelsOn: NOTIFICATION_CHANNELS.filter((c) => s.switches.reminder[c]),
  };
}
