import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type { NotificationChannel } from "@/lib/db/schema";
import {
  PARENT_UPDATE_LANGUAGES,
  PARENT_UPDATE_TYPES,
  type ParentUpdateLanguage,
  type ParentUpdateStatus,
  type ParentUpdateType,
} from "@/lib/db/schema/parent-updates";
import { enqueueJob } from "@/jobs/runner";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import { staffMayFollowStudent } from "@/modules/continuity/history";
import {
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  assertFeature,
  isFeatureEnabled,
} from "@/modules/operations/feature-flags";
import { checkRecipients } from "@/modules/notifications/consent";
import { checkWording, TYPE_DEFAULTS, withinCap } from "./parent-update-rules";

/**
 * Parent continuity (Phase 73, ADR-0078), the staff side.
 *
 * - The institute chooses which update types it sends (`progress`: progress and how to help; `milestone`: something the
 *   child can now do), a frequency cap per guardian and type, and the language of the fixed heading.
 * - A teacher writes an update about one child they may follow (Phase 69 scope) and confirms it; nothing is sent before
 *   that, and a confirmed update never changes (withdraw and write another). The wording check refuses comparisons
 *   with other children, labels and "the system thinks" presented as fact.
 * - Sending makes one `parent_communication_records` row per guardian and channel: queued with an outbox job, or
 *   skipped with the reason (opted out of the type, the frequency cap, or the resolver's consent and area checks).
 *   The job re-checks everything when it sends.
 */
export const PARENT_UPDATES_FLAG = "education.parent_updates" as const;
const pu = schema.parentUpdates;
const pcr = schema.parentCommunicationRecords;
const pus = schema.parentUpdateSettings;
const puo = schema.parentUpdateOptOuts;
const idSchema = z.uuid();

export class ParentUpdateError extends Error {
  constructor(
    message: string,
    readonly code: "not_found" | "input" | "off" | "state" = "input",
  ) {
    super(message);
    this.name = "ParentUpdateError";
  }
}

const WORDING_MESSAGES = {
  comparison:
    "Please don't compare the child with other children (ranks, averages, “than others”).",
  label:
    "Please describe what the child did, not a label (such as weak, slow or gifted).",
  machine_as_fact:
    "Please write what you saw yourself; don't present what a system or AI “thinks” as a fact.",
} as const;

const audit = (
  db: DbExecutor,
  context: AccessContext,
  action: string,
  resourceId: string,
  values: Record<string, unknown> = {},
) =>
  writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action,
    resourceType: "parent_update",
    resourceId,
    newValues: values,
    requestId: context.requestId ?? null,
  });

// ------------------------------------------------------------------ settings

export type TypeSetting = {
  type: ParentUpdateType;
  enabled: boolean;
  minDaysBetween: number;
  language: ParentUpdateLanguage;
};

export async function loadTypeSettings(
  db: DbExecutor,
  tenantId: string,
): Promise<Record<ParentUpdateType, TypeSetting>> {
  const rows = await db.select().from(pus).where(eq(pus.tenantId, tenantId));
  const out = {} as Record<ParentUpdateType, TypeSetting>;
  for (const type of PARENT_UPDATE_TYPES) {
    const row = rows.find((r) => r.type === type);
    out[type] = row
      ? {
          type,
          enabled: row.enabled,
          minDaysBetween: row.minDaysBetween,
          language: row.language,
        }
      : { type, enabled: false, ...TYPE_DEFAULTS[type] };
  }
  return out;
}

export async function getTypeSettings(
  db: Database,
  context: AccessContext,
): Promise<TypeSetting[] | null> {
  if (!can(context, "parent_updates.manage")) return null;
  if (!(await isFeatureEnabled(db, context.tenantId, PARENT_UPDATES_FLAG)))
    return null;
  return Object.values(await loadTypeSettings(db, context.tenantId));
}

export const typeSettingSchema = z.object({
  type: z.enum(PARENT_UPDATE_TYPES, "Choose a type."),
  enabled: z.boolean(),
  minDaysBetween: z.coerce
    .number()
    .int()
    .min(1, "At least 1 day.")
    .max(90, "At most 90 days."),
  language: z.enum(PARENT_UPDATE_LANGUAGES, "Choose a language."),
});

export async function saveTypeSetting(
  db: Database,
  context: AccessContext,
  input: z.input<typeof typeSettingSchema>,
): Promise<void> {
  if (!can(context, "parent_updates.manage"))
    throw new ParentUpdateError("Not found.", "not_found");
  await assertFeature(db, context.tenantId, PARENT_UPDATES_FLAG);
  const d = typeSettingSchema.parse(input);
  await db.transaction(async (tx) => {
    await tx
      .insert(pus)
      .values({
        tenantId: context.tenantId,
        type: d.type,
        enabled: d.enabled,
        minDaysBetween: d.minDaysBetween,
        language: d.language,
        changedByUserId: context.userId,
      })
      .onConflictDoUpdate({
        target: [pus.tenantId, pus.type],
        set: {
          enabled: d.enabled,
          minDaysBetween: d.minDaysBetween,
          language: d.language,
          changedByUserId: context.userId,
        },
      });
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "parent_update_settings.saved",
      resourceType: "parent_update_settings",
      resourceId: context.tenantId,
      newValues: d,
      requestId: context.requestId ?? null,
    });
  });
}

// ------------------------------------------------------------------- updates

const textSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, "Write the update.")
    .max(600, "At most 600 characters."),
  howToHelp: z.string().trim().max(300, "At most 300 characters.").default(""),
});
export const newUpdateSchema = textSchema.extend({
  studentId: z.uuid("Choose a student."),
  type: z.enum(PARENT_UPDATE_TYPES, "Choose a type."),
});

function assertWording(body: string, howToHelp: string) {
  const problems = checkWording(body, howToHelp);
  if (problems.length)
    throw new ParentUpdateError(
      problems.map((p) => WORDING_MESSAGES[p]).join(" "),
    );
}

async function followed(
  db: Database,
  context: AccessContext,
  studentId: string,
) {
  if (!can(context, "parent_updates.write"))
    throw new ParentUpdateError("Not found.", "not_found");
  await assertFeature(db, context.tenantId, PARENT_UPDATES_FLAG);
  const follow = await staffMayFollowStudent(db, context, studentId);
  if (!follow) throw new ParentUpdateError("Not found.", "not_found");
  return follow;
}

async function loadUpdate(db: Database, context: AccessContext, id: string) {
  if (!idSchema.safeParse(id).success)
    throw new ParentUpdateError("Not found.", "not_found");
  const [row] = await db
    .select()
    .from(pu)
    .where(and(eq(pu.tenantId, context.tenantId), eq(pu.id, id)));
  if (!row) throw new ParentUpdateError("Not found.", "not_found");
  const follow = await followed(db, context, row.studentId);
  return { row, follow };
}

export async function createParentUpdate(
  db: Database,
  context: AccessContext,
  input: z.input<typeof newUpdateSchema>,
): Promise<{ id: string }> {
  const d = newUpdateSchema.parse(input);
  await followed(db, context, d.studentId);
  assertWording(d.body, d.howToHelp);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(pu)
      .values({
        tenantId: context.tenantId,
        studentId: d.studentId,
        type: d.type,
        body: d.body,
        howToHelp: d.howToHelp,
        writtenByUserId: context.userId,
      })
      .returning({ id: pu.id });
    await audit(tx, context, "parent_update.drafted", row!.id, {
      type: d.type,
      student: d.studentId,
    });
    return { id: row!.id };
  });
}

export async function editParentUpdate(
  db: Database,
  context: AccessContext,
  id: string,
  input: z.input<typeof textSchema>,
): Promise<void> {
  const { row } = await loadUpdate(db, context, id);
  if (row.status !== "draft")
    throw new ParentUpdateError(
      "A confirmed update cannot be changed. Withdraw it and write another.",
      "state",
    );
  const d = textSchema.parse(input);
  assertWording(d.body, d.howToHelp);
  await db.transaction(async (tx) => {
    await tx
      .update(pu)
      .set({ body: d.body, howToHelp: d.howToHelp })
      .where(and(eq(pu.tenantId, context.tenantId), eq(pu.id, id)));
    await audit(tx, context, "parent_update.edited", id);
  });
}

export async function deleteParentUpdateDraft(
  db: Database,
  context: AccessContext,
  id: string,
): Promise<void> {
  const { row } = await loadUpdate(db, context, id);
  if (row.status !== "draft")
    throw new ParentUpdateError("Only a draft can be deleted.", "state");
  await db.transaction(async (tx) => {
    await tx
      .delete(pu)
      .where(and(eq(pu.tenantId, context.tenantId), eq(pu.id, id)));
    await audit(tx, context, "parent_update.draft_deleted", id);
  });
}

/** A teacher confirms the content (wording checked again). Only confirmed updates are ever sent. */
export async function confirmParentUpdate(
  db: Database,
  context: AccessContext,
  id: string,
): Promise<void> {
  const { row } = await loadUpdate(db, context, id);
  if (row.status !== "draft")
    throw new ParentUpdateError("Already confirmed.", "state");
  assertWording(row.body, row.howToHelp);
  await db.transaction(async (tx) => {
    await tx
      .update(pu)
      .set({
        status: "confirmed",
        confirmedAt: new Date(),
        confirmedByUserId: context.userId,
      })
      .where(and(eq(pu.tenantId, context.tenantId), eq(pu.id, id)));
    await audit(tx, context, "parent_update.confirmed", id);
  });
}

export async function withdrawParentUpdate(
  db: Database,
  context: AccessContext,
  id: string,
  reason: string,
): Promise<void> {
  const { row } = await loadUpdate(db, context, id);
  if (row.status !== "confirmed")
    throw new ParentUpdateError(
      "Only a confirmed update is withdrawn.",
      "state",
    );
  const why = z
    .string()
    .trim()
    .min(1, "Give a reason.")
    .max(300, "At most 300 characters.")
    .parse(reason);
  await db.transaction(async (tx) => {
    await tx
      .update(pu)
      .set({
        status: "withdrawn",
        withdrawnAt: new Date(),
        withdrawnReason: why,
      })
      .where(and(eq(pu.tenantId, context.tenantId), eq(pu.id, id)));
    await audit(tx, context, "parent_update.withdrawn", id, { reason: why });
  });
}

export type SendResult = { queued: number; skipped: number; already: number };

/**
 * Sends a confirmed update to the child's guardians on each channel. A guardian who opted out of the type, or who had
 * an update of this type within the cap, is recorded as skipped with the reason; so is one the resolver skips
 * (opt-out, consent, link, area, their own channel choice). The institute's own channel switch being off records
 * nothing. Never twice for an update, guardian and channel.
 */
export async function sendParentUpdate(
  db: Database,
  context: AccessContext,
  id: string,
  now: Date = new Date(),
): Promise<SendResult> {
  const { row } = await loadUpdate(db, context, id);
  if (row.status !== "confirmed")
    throw new ParentUpdateError(
      "Confirm the update before sending it.",
      "state",
    );
  const settings = (await loadTypeSettings(db, context.tenantId))[row.type];
  if (!settings.enabled)
    throw new ParentUpdateError(
      "The institute does not send this type of update. Ask the owner to turn it on.",
      "off",
    );
  const result: SendResult = { queued: 0, skipped: 0, already: 0 };
  const optedOut = new Set(
    (
      await db
        .select({ guardianId: puo.guardianId })
        .from(puo)
        .where(and(eq(puo.tenantId, context.tenantId), eq(puo.type, row.type)))
    ).map((r) => r.guardianId),
  );
  const since = new Date(now.getTime() - settings.minDaysBetween * 86_400_000);
  for (const channel of ["whatsapp", "email"] as NotificationChannel[]) {
    const checks = await checkRecipients(db, {
      tenantId: context.tenantId,
      studentId: row.studentId,
      event: "parent_update",
      channel,
      at: now,
    });
    for (const c of checks) {
      if (c.decision.kind === "skip" && c.reason === "institute_off") continue;
      await db.transaction(async (tx) => {
        const [existing] = await tx
          .select({ id: pcr.id })
          .from(pcr)
          .where(
            and(
              eq(pcr.tenantId, context.tenantId),
              eq(pcr.updateId, id),
              eq(pcr.guardianId, c.guardianId),
              eq(pcr.channel, channel),
            ),
          );
        if (existing) {
          result.already += 1;
          return;
        }
        let skip: string | null = null;
        if (optedOut.has(c.guardianId)) skip = "type_opted_out";
        else if (c.decision.kind === "skip") skip = c.reason;
        else {
          const [last] = await tx
            .select({ at: pcr.createdAt })
            .from(pcr)
            .where(
              and(
                eq(pcr.tenantId, context.tenantId),
                eq(pcr.guardianId, c.guardianId),
                eq(pcr.type, row.type),
                eq(pcr.channel, channel),
                eq(pcr.status, "queued"),
                gt(pcr.createdAt, since),
              ),
            )
            .orderBy(desc(pcr.createdAt))
            .limit(1);
          if (last && !withinCap(last.at, settings.minDaysBetween, now))
            skip = "frequency_cap";
        }
        const recordId = randomUUID();
        const job = skip
          ? null
          : await enqueueJob(tx, {
              tenantId: context.tenantId,
              event: "parent_update",
              channel,
              resourceType: "parent_communication_record",
              resourceId: recordId,
              idempotencyKey: `parent_update:${id}:${c.guardianId}`,
              createdByUserId: context.userId,
            });
        await tx.insert(pcr).values({
          id: recordId,
          tenantId: context.tenantId,
          updateId: id,
          studentId: row.studentId,
          guardianId: c.guardianId,
          type: row.type,
          channel,
          status: job ? "queued" : "skipped",
          skipReason: job ? null : skip,
          jobId: job?.id ?? null,
          queuedByUserId: context.userId,
        });
        if (job) result.queued += 1;
        else result.skipped += 1;
      });
    }
  }
  await audit(db, context, "parent_update.sent", id, result);
  return result;
}

// ------------------------------------------------------------------- reading

export type UpdateListItem = {
  id: string;
  studentId: string;
  studentName: string;
  type: ParentUpdateType;
  status: ParentUpdateStatus;
  body: string;
  createdAt: Date;
};

/**
 * Recent updates the person may see: with `homework.review`, those in their branches; otherwise the ones they wrote
 * about students they still follow. One student only when `studentId` is given.
 */
export async function listParentUpdates(
  db: Database,
  context: AccessContext,
  studentId?: string,
): Promise<UpdateListItem[] | null> {
  if (!can(context, "parent_updates.write")) return null;
  if (!(await isFeatureEnabled(db, context.tenantId, PARENT_UPDATES_FLAG)))
    return null;
  if (studentId && !(await staffMayFollowStudent(db, context, studentId)))
    return [];
  const st = schema.students;
  const rows = await db
    .select({
      id: pu.id,
      studentId: pu.studentId,
      studentName: st.fullName,
      type: pu.type,
      status: pu.status,
      body: pu.body,
      createdAt: pu.createdAt,
      writtenBy: pu.writtenByUserId,
      branches: sql<
        string[]
      >`array(select e.branch_id::text from student_enrollments e
        where e.tenant_id = ${pu.tenantId} and e.student_id = ${pu.studentId} and e.status in ('active', 'completed'))`,
    })
    .from(pu)
    .innerJoin(st, and(eq(st.tenantId, pu.tenantId), eq(st.id, pu.studentId)))
    .where(
      and(
        eq(pu.tenantId, context.tenantId),
        studentId ? eq(pu.studentId, studentId) : undefined,
      ),
    )
    .orderBy(desc(pu.createdAt))
    .limit(200);
  const reviewer = can(context, "homework.review");
  return rows
    .filter((r) =>
      studentId
        ? true
        : reviewer
          ? r.branches.some((b) => canAccessBranch(context, b))
          : r.writtenBy === context.userId,
    )
    .slice(0, 100)
    .map((r) => ({
      id: r.id,
      studentId: r.studentId,
      studentName: r.studentName,
      type: r.type,
      status: r.status,
      body: r.body,
      createdAt: r.createdAt,
    }));
}

export type UpdateDetail = UpdateListItem & {
  howToHelp: string;
  confirmedAt: Date | null;
  withdrawnReason: string | null;
  typeEnabled: boolean;
  records: {
    guardianName: string;
    channel: string;
    status: "queued" | "skipped";
    skipReason: string | null;
    delivery: string | null;
    at: Date;
  }[];
};

export async function getParentUpdate(
  db: Database,
  context: AccessContext,
  id: string,
): Promise<UpdateDetail | null> {
  try {
    const { row, follow } = await loadUpdate(db, context, id);
    const g = schema.guardians;
    const d = schema.notificationDeliveries;
    const records = await db
      .select({
        guardianName: g.fullName,
        channel: pcr.channel,
        status: pcr.status,
        skipReason: pcr.skipReason,
        delivery: d.status,
        at: pcr.createdAt,
      })
      .from(pcr)
      .innerJoin(g, and(eq(g.tenantId, pcr.tenantId), eq(g.id, pcr.guardianId)))
      .leftJoin(
        d,
        and(
          eq(d.tenantId, pcr.tenantId),
          eq(d.jobId, pcr.jobId),
          eq(d.guardianId, pcr.guardianId),
        ),
      )
      .where(and(eq(pcr.tenantId, context.tenantId), eq(pcr.updateId, id)))
      .orderBy(pcr.createdAt);
    const settings = await loadTypeSettings(db, context.tenantId);
    return {
      id: row.id,
      studentId: row.studentId,
      studentName: follow.fullName,
      type: row.type,
      status: row.status,
      body: row.body,
      howToHelp: row.howToHelp,
      createdAt: row.createdAt,
      confirmedAt: row.confirmedAt,
      withdrawnReason: row.withdrawnReason,
      typeEnabled: settings[row.type].enabled,
      records,
    };
  } catch (error) {
    if (error instanceof ParentUpdateError) return null;
    throw error;
  }
}

// -------------------------------------------------------------------- review

export type MonthReview = {
  month: string;
  types: {
    type: ParentUpdateType;
    enabled: boolean;
    minDaysBetween: number;
    confirmed: number;
    withdrawn: number;
    queued: number;
    skipped: Record<string, number>;
    delivered: number;
    read: number;
    failed: number;
    optedOut: number;
  }[];
  /** Guardians linked to an active child, and how many of those the institute recorded consent for. */
  guardians: { linked: number; consent: number; verified: number };
  /** The most updates any one guardian was queued in the month (all types and channels). */
  mostToOneGuardian: number;
};

const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

/** The monthly review (`parent_updates.manage`): consent, access, delivery results and frequency. Counts only. */
export async function parentUpdateReview(
  db: Database,
  context: AccessContext,
  month: string,
): Promise<MonthReview | null> {
  if (!can(context, "parent_updates.manage")) return null;
  if (!(await isFeatureEnabled(db, context.tenantId, PARENT_UPDATES_FLAG)))
    return null;
  if (!monthSchema.safeParse(month).success) return null;
  const t = context.tenantId;
  const tz = sql`coalesce((select timezone from tenant_settings where tenant_id = ${t}), 'UTC')`;
  const inMonth = (column: ReturnType<typeof sql>) =>
    sql`to_char((${column} at time zone ${tz}), 'YYYY-MM') = ${month}`;
  const settings = await loadTypeSettings(db, t);
  const [updates, records, optOuts, guardians, most] = await Promise.all([
    db.execute<{
      type: ParentUpdateType;
      confirmed: number;
      withdrawn: number;
    }>(sql`
      select type, count(*) filter (where confirmed_at is not null and ${inMonth(sql`confirmed_at`)})::int as confirmed,
        count(*) filter (where withdrawn_at is not null and ${inMonth(sql`withdrawn_at`)})::int as withdrawn
      from parent_updates where tenant_id = ${t} group by type`),
    db.execute<{
      type: ParentUpdateType;
      status: string;
      reason: string | null;
      delivery: string | null;
      n: number;
    }>(sql`
      select r.type, r.status, r.skip_reason as reason, d.status as delivery, count(*)::int as n
      from parent_communication_records r
      left join notification_deliveries d on d.tenant_id = r.tenant_id and d.job_id = r.job_id and d.guardian_id = r.guardian_id
      where r.tenant_id = ${t} and ${inMonth(sql`r.created_at`)}
      group by 1, 2, 3, 4`),
    db.execute<{ type: ParentUpdateType; n: number }>(sql`
      select type, count(*)::int as n from parent_update_opt_outs where tenant_id = ${t} group by type`),
    db.execute<{ linked: number; consent: number; verified: number }>(sql`
      select count(distinct sg.guardian_id)::int as linked,
        count(distinct sg.guardian_id) filter (where sg.may_receive_messages)::int as consent,
        count(distinct sg.guardian_id) filter (where sg.verification_status = 'verified' and sg.access_status = 'active')::int as verified
      from student_guardians sg
      where sg.tenant_id = ${t} and exists (select 1 from student_enrollments e
        where e.tenant_id = sg.tenant_id and e.student_id = sg.student_id and e.status = 'active')`),
    db.execute<{ n: number }>(sql`
      select coalesce(max(c), 0)::int as n from (select count(*) as c from parent_communication_records
        where tenant_id = ${t} and status = 'queued' and ${inMonth(sql`created_at`)} group by guardian_id) x`),
  ]);
  return {
    month,
    types: PARENT_UPDATE_TYPES.map((type) => {
      const u = updates.rows.find((r) => r.type === type);
      const mine = records.rows.filter((r) => r.type === type);
      const skipped: Record<string, number> = {};
      for (const r of mine)
        if (r.status === "skipped" && r.reason)
          skipped[r.reason] = (skipped[r.reason] ?? 0) + r.n;
      const count = (f: (r: (typeof mine)[number]) => boolean) =>
        mine.filter(f).reduce((a, r) => a + r.n, 0);
      return {
        type,
        enabled: settings[type].enabled,
        minDaysBetween: settings[type].minDaysBetween,
        confirmed: u?.confirmed ?? 0,
        withdrawn: u?.withdrawn ?? 0,
        queued: count((r) => r.status === "queued"),
        skipped,
        delivered: count((r) => r.delivery === "delivered"),
        read: count((r) => r.delivery === "read"),
        failed: count((r) => r.delivery === "failed"),
        optedOut: optOuts.rows.find((r) => r.type === type)?.n ?? 0,
      };
    }),
    guardians: guardians.rows[0] ?? { linked: 0, consent: 0, verified: 0 },
    mostToOneGuardian: most.rows[0]?.n ?? 0,
  };
}

/** Students the person may write an update about, for the "new update" form (names only). */
export async function updateStudentChoices(
  db: Database,
  context: AccessContext,
  studentIds: string[],
): Promise<{ id: string; fullName: string }[]> {
  const out: { id: string; fullName: string }[] = [];
  for (const id of studentIds) {
    const follow = idSchema.safeParse(id).success
      ? await staffMayFollowStudent(db, context, id)
      : null;
    if (follow) out.push({ id, fullName: follow.fullName });
  }
  return out;
}
