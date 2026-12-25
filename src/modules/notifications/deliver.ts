import { and, eq, inArray } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { NotificationEvent } from "@/lib/db/schema/notifications";
import type { EmailProvider } from "@/integrations/email/types";
import { toWhatsAppNumber } from "@/integrations/whatsapp/phone";
import {
  offProvider,
  type SendResult,
  type WhatsAppProvider,
} from "@/integrations/whatsapp/types";
import type { ClaimedJob, JobOutcome } from "@/jobs/runner";
import { checkRecipients, type RecipientCheck } from "./consent";

/**
 * The delivery loop every notification job shares (Phases 25B.1 and 26B, ADR-0032, ADR-0033). Per guardian: the
 * resolver's decision (skip, defer, send), then one delivery row and one send. Guardians already handled by this job
 * are skipped on a re-run, so a retry never sends twice to the same person. It writes only the job's deliveries.
 */
const dl = schema.notificationDeliveries;
const DONE = ["queued", "sent", "delivered", "read", "failed"] as const;

/** WhatsApp is chosen per job: each institute sends from its own account (ADR-0091). */
export type Providers = {
  whatsapp:
    | WhatsAppProvider
    | ((db: Database, tenantId: string) => Promise<WhatsAppProvider>);
  email: EmailProvider;
};

/** What to send, per channel. Built by the event's handler from the resource it read. */
export type Content = {
  /** WhatsApp template body parameters, in order. */
  parameters: string[];
  /** Email subject and plain text. */
  subject: string;
  text: string;
};

async function setDelivery(
  db: Database,
  id: string,
  values: Partial<typeof dl.$inferInsert>,
) {
  await db.update(dl).set(values).where(eq(dl.id, id));
}

export async function deliver(
  db: Database,
  job: ClaimedJob,
  input: {
    providers: Providers;
    studentId: string;
    /** Only this guardian (a per-guardian job, Phase 39); otherwise every guardian of the student. */
    guardianId?: string;
    at: Date;
    content: Content;
  },
): Promise<JobOutcome> {
  const event = job.event as NotificationEvent;
  const channel = job.channel as "whatsapp" | "email";
  // The resolver decides (ADR-0033); this loop only acts on its decisions.
  const recipients = (
    await checkRecipients(db, {
      tenantId: job.tenantId,
      studentId: input.studentId,
      event,
      channel,
      at: input.at,
    })
  ).filter(
    (r) =>
      r.decision.kind !== "skip" &&
      (!input.guardianId || r.guardianId === input.guardianId),
  );
  if (recipients.length === 0) return { kind: "give_up", code: "no_recipient" };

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
  let template: { name: string; language: string } | undefined;
  if (channel === "whatsapp") {
    const mt = schema.messageTemplates;
    [template] = await db
      .select({ name: mt.providerTemplate, language: mt.language })
      .from(mt)
      .where(
        and(
          eq(mt.tenantId, job.tenantId),
          eq(mt.event, event),
          eq(mt.channel, "whatsapp"),
          eq(mt.active, true),
        ),
      )
      .orderBy(mt.language)
      .limit(1);
  }

  const providers = {
    email: input.providers.email,
    whatsapp:
      typeof input.providers.whatsapp !== "function"
        ? input.providers.whatsapp
        : channel === "whatsapp"
          ? await input.providers.whatsapp(db, job.tenantId)
          : offProvider,
  };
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
      .onConflictDoNothing({ target: [dl.tenantId, dl.jobId, dl.guardianId] });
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
    const result = await sendOne(channel, r, template, {
      providers,
      content: input.content,
    });
    if (
      result === "template_missing" ||
      result === "phone_invalid" ||
      result === "no_email"
    ) {
      await fail(result);
      continue;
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
}

async function sendOne(
  channel: "whatsapp" | "email",
  r: RecipientCheck,
  template: { name: string; language: string } | undefined,
  input: {
    providers: { whatsapp: WhatsAppProvider; email: EmailProvider };
    content: Content;
  },
): Promise<SendResult | "template_missing" | "phone_invalid" | "no_email"> {
  try {
    if (channel === "whatsapp") {
      if (!template) return "template_missing";
      const to = toWhatsAppNumber(r.phone);
      if (!to) return "phone_invalid";
      return await input.providers.whatsapp.sendTemplate({
        to,
        template: template.name,
        language: template.language,
        parameters: input.content.parameters,
      });
    }
    if (!r.email) return "no_email";
    return await input.providers.email.send({
      to: r.email,
      subject: input.content.subject,
      text: input.content.text,
    });
  } catch {
    // A provider SDK or network crash. Never its message: it may carry the address or the text.
    return { ok: false, code: "provider_crash", retryable: true };
  }
}
