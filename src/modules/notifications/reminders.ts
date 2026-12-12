import { isNotNull, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import { NOTIFICATION_CHANNELS } from "@/lib/db/schema/notifications";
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
 * One reminder per overdue invoice per channel per week at most; an invoice paid or cancelled in the meantime is
 * skipped when its job runs.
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

const WEEK_MS = 7 * 86_400_000;

/**
 * Queues reminder jobs for an institute's overdue invoices (unpaid balance, due before today, not cancelled). Does
 * nothing unless reminders are approved and on for a channel. Bounded per call. Returns how many jobs were created.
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
  if (channels.length === 0) return 0;
  const due = await db.execute<{ id: string }>(sql`
    select i.id
    from fee_invoices i
    join tenant_settings ts on ts.tenant_id = i.tenant_id
    where i.tenant_id = ${tenantId}
      and i.due_on < (${now.toISOString()}::timestamptz at time zone ts.timezone)::date
      and not exists (select 1 from fee_invoice_cancellations c where c.tenant_id = i.tenant_id and c.invoice_id = i.id)
      and (select coalesce(sum(it.amount_paise), 0) from fee_invoice_items it
             where it.tenant_id = i.tenant_id and it.invoice_id = i.id)
        > (select coalesce(sum(a.amount_paise), 0) from payment_allocations a
             where a.tenant_id = i.tenant_id and a.invoice_id = i.id
               and not exists (select 1 from payment_allocation_reversals ar
                               where ar.tenant_id = a.tenant_id and ar.allocation_id = a.id))
    order by i.due_on, i.id
    limit ${limit}`);
  const week = Math.floor(now.getTime() / WEEK_MS);
  let created = 0;
  for (const { id } of due.rows)
    for (const channel of channels) {
      const result = await enqueueJob(db, {
        tenantId,
        event: "reminder",
        channel,
        resourceType: "fee_invoice",
        resourceId: id,
        idempotencyKey: `invoice:${id}:week:${week}`,
      });
      if (result.created) created += 1;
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
    total: string;
    allocated: string;
    institute_name: string;
    cancelled: boolean;
  }>(sql`
    select e.student_id, s.full_name as student_name, i.invoice_number, i.due_on::text, t.name as institute_name,
      (select coalesce(sum(it.amount_paise), 0) from fee_invoice_items it
         where it.tenant_id = i.tenant_id and it.invoice_id = i.id)::text as total,
      (select coalesce(sum(a.amount_paise), 0) from payment_allocations a
         where a.tenant_id = i.tenant_id and a.invoice_id = i.id
           and not exists (select 1 from payment_allocation_reversals ar
                           where ar.tenant_id = a.tenant_id and ar.allocation_id = a.id))::text as allocated,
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
    outstandingPaise: Number(row.total) - Number(row.allocated),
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
