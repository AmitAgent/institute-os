import { and, eq, inArray, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { WhatsAppProvider } from "@/integrations/whatsapp/types";
import { toWhatsAppNumber } from "@/integrations/whatsapp/phone";
import type { ClaimedJob, JobHandler, JobOutcome } from "@/jobs/runner";
import { formatDay } from "@/modules/finance/format";
import { formatPaise, type Paise } from "@/modules/finance/money";
import { checkRecipients } from "./consent";

/**
 * Sends a payment's receipt on WhatsApp (Phase 25B.1, ADR-0032). Runs in the job runner, never in the payment
 * request. It only ever writes the job and its deliveries: payments and receipts are read, never changed.
 *
 * Per guardian: the resolver's decision (skip, defer to the end of quiet hours, or send), then one delivery row and one
 * send.
 * Already-handled guardians are skipped on a re-run, so a retry never sends twice to the same person.
 */
const dl = schema.notificationDeliveries;
const DONE = ["queued", "sent", "delivered", "read", "failed"] as const;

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

async function setDelivery(
  db: Database,
  id: string,
  values: Partial<typeof dl.$inferInsert>,
) {
  await db.update(dl).set(values).where(eq(dl.id, id));
}

export function receiptWhatsAppHandler(
  provider: WhatsAppProvider,
  now: () => Date = () => new Date(),
): JobHandler {
  return async (db, job): Promise<JobOutcome> => {
    if (job.resourceType !== "payment")
      return { kind: "give_up", code: "bad_resource" };
    const payment = await loadPayment(db, job);
    if (!payment) return { kind: "give_up", code: "payment_missing" };
    if (payment.reversed) return { kind: "give_up", code: "payment_reversed" };

    const at = now();
    // The resolver decides (ADR-0033); this handler only acts on its decisions.
    const recipients = (
      await checkRecipients(db, {
        tenantId: job.tenantId,
        studentId: payment.studentId,
        event: "receipt",
        channel: "whatsapp",
        at,
      })
    ).filter((r) => r.decision.kind !== "skip");
    if (recipients.length === 0)
      return { kind: "give_up", code: "no_recipient" };

    const handled = new Set(
      (
        await db
          .select({ guardianId: dl.guardianId })
          .from(dl)
          .where(
            and(
              eq(dl.tenantId, job.tenantId),
              eq(dl.jobId, job.id),
              inArray(dl.status, [...DONE]),
            ),
          )
      ).map((r) => r.guardianId),
    );
    const mt = schema.messageTemplates;
    const [template] = await db
      .select({ name: mt.providerTemplate, language: mt.language })
      .from(mt)
      .where(
        and(
          eq(mt.tenantId, job.tenantId),
          eq(mt.event, "receipt"),
          eq(mt.channel, "whatsapp"),
          eq(mt.active, true),
        ),
      )
      .orderBy(mt.language)
      .limit(1);

    let deferUntil = null as Date | null;
    let retryCode = null as string | null;
    let gaveUp = false;
    for (const r of recipients) {
      if (handled.has(r.guardianId)) continue;
      if (r.decision.kind === "defer") {
        const quiet = r.decision.until;
        deferUntil = deferUntil && deferUntil < quiet ? deferUntil : quiet;
        continue;
      }
      await db
        .insert(dl)
        .values({
          tenantId: job.tenantId,
          jobId: job.id,
          event: job.event,
          channel: job.channel,
          guardianId: r.guardianId,
          resourceType: job.resourceType,
          resourceId: job.resourceId,
        })
        .onConflictDoNothing({
          target: [dl.tenantId, dl.jobId, dl.guardianId],
        });
      const [row] = await db
        .select({ id: dl.id, attempts: dl.attempts })
        .from(dl)
        .where(
          and(
            eq(dl.tenantId, job.tenantId),
            eq(dl.jobId, job.id),
            eq(dl.guardianId, r.guardianId),
          ),
        );
      const id = row!.id;
      const attempts = row!.attempts + 1;
      const fail = (code: string) =>
        setDelivery(db, id, {
          status: "failed",
          errorCode: code,
          failedAt: new Date(),
          attempts,
        });
      if (!template) {
        await fail("template_missing");
        continue;
      }
      const to = toWhatsAppNumber(r.phone);
      if (!to) {
        await fail("phone_invalid");
        continue;
      }
      let result;
      try {
        result = await provider.sendTemplate({
          to,
          template: template.name,
          language: template.language,
          parameters: [
            payment.studentName,
            payment.receiptNumber,
            formatPaise(payment.amountPaise as Paise),
            formatDay(payment.receivedOn),
            payment.instituteName,
          ],
        });
      } catch {
        result = {
          ok: false as const,
          code: "provider_crash",
          retryable: true,
        };
      }
      if (result.ok) {
        await setDelivery(db, id, {
          status: "queued",
          providerMessageId: result.providerMessageId,
          errorCode: null,
          attempts,
          sentAt: new Date(),
        });
      } else if (result.retryable && job.attempts < job.maxAttempts) {
        await setDelivery(db, id, {
          status: "retry_scheduled",
          errorCode: result.code,
          attempts,
        });
        retryCode ??= result.code;
      } else {
        gaveUp ||= result.retryable;
        await fail(result.retryable ? "gave_up" : result.code);
      }
    }
    if (retryCode) return { kind: "retry", code: retryCode };
    if (deferUntil) return { kind: "defer", until: deferUntil };
    // Out of retries for someone: the job fails visibly rather than reading as a success.
    if (gaveUp) return { kind: "give_up", code: "gave_up" };
    return { kind: "done" };
  };
}
