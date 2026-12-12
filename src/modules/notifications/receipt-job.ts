import { sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import { offEmail } from "@/integrations/email/types";
import type { WhatsAppProvider } from "@/integrations/whatsapp/types";
import type { ClaimedJob, JobHandler, JobOutcome } from "@/jobs/runner";
import { formatDay } from "@/modules/finance/format";
import { formatPaise, type Paise } from "@/modules/finance/money";
import { deliver, type Providers } from "./deliver";

/**
 * Sends a payment's receipt on WhatsApp or email (Phases 25B.1 and 26B, ADR-0032). Runs in the job runner, never in
 * the payment request. It only ever writes the job and its deliveries: payments and receipts are read, never changed.
 */

type Prepared = {
  studentName: string;
  receiptNumber: string;
  amountPaise: number;
  receivedOn: string;
  instituteName: string;
  timeZone: string;
  studentId: string;
  reversed: boolean;
};

async function loadPayment(
  db: Database,
  job: ClaimedJob,
): Promise<Prepared | null> {
  const rows = await db.execute<{
    student_id: string;
    student_name: string;
    receipt_number: string | null;
    amount_paise: string;
    received_on: string;
    institute_name: string;
    timezone: string;
    reversed: boolean;
  }>(sql`
    select p.student_id, s.full_name as student_name, r.receipt_number, p.amount_paise::text, p.received_on::text,
      t.name as institute_name, ts.timezone,
      exists (select 1 from payment_reversals pr where pr.tenant_id = p.tenant_id and pr.payment_id = p.id) as reversed
    from payments p
    join students s on s.tenant_id = p.tenant_id and s.id = p.student_id
    join tenants t on t.id = p.tenant_id
    join tenant_settings ts on ts.tenant_id = p.tenant_id
    left join receipts r on r.tenant_id = p.tenant_id and r.payment_id = p.id
    where p.tenant_id = ${job.tenantId} and p.id = ${job.resourceId}`);
  const row = rows.rows[0];
  if (!row || !row.receipt_number) return null;
  return {
    studentId: row.student_id,
    studentName: row.student_name,
    receiptNumber: row.receipt_number,
    amountPaise: Number(row.amount_paise),
    receivedOn: row.received_on,
    instituteName: row.institute_name,
    timeZone: row.timezone,
    reversed: row.reversed,
  };
}

/** The receipt handler for either channel (the job says which). */
export function receiptHandler(
  providers: Providers,
  now: () => Date = () => new Date(),
): JobHandler {
  return async (db, job): Promise<JobOutcome> => {
    if (job.resourceType !== "payment")
      return { kind: "give_up", code: "bad_resource" };
    const payment = await loadPayment(db, job);
    if (!payment) return { kind: "give_up", code: "payment_missing" };
    if (payment.reversed) return { kind: "give_up", code: "payment_reversed" };
    const amount = formatPaise(payment.amountPaise as Paise);
    const day = formatDay(payment.receivedOn);
    return deliver(db, job, {
      providers,
      studentId: payment.studentId,
      at: now(),
      content: {
        parameters: [
          payment.studentName,
          payment.receiptNumber,
          amount,
          day,
          payment.instituteName,
        ],
        subject: `Receipt ${payment.receiptNumber} from ${payment.instituteName}`,
        text: [
          `${payment.instituteName} received ${amount} for ${payment.studentName} on ${day}.`,
          `Receipt number: ${payment.receiptNumber}.`,
          "You can download the receipt in the parent portal.",
        ].join("\n\n"),
      },
    });
  };
}

/** The Phase 25 WhatsApp-only form, kept for its callers and tests. */
export function receiptWhatsAppHandler(
  provider: WhatsAppProvider,
  now: () => Date = () => new Date(),
): JobHandler {
  return receiptHandler({ whatsapp: provider, email: offEmail }, now);
}
