import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { NotificationChannel } from "@/lib/db/schema";
import type { LearningNoteItem } from "@/lib/db/schema/interventions";
import { enqueueJob } from "@/jobs/runner";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import { shiftDay } from "@/modules/attendance";
import { checkRecipients } from "@/modules/notifications/consent";

/**
 * The weekly parent learning note (Phase 64, ADR-0069): "what was taught this week and how to help at home".
 *
 * Built only from confirmed lesson records (accepted concepts of the child's current classes and batches) and the
 * "how to help at home" tips teachers wrote: no marks, no ranks, no comparisons, no evidence about the child. Behind
 * `education.parent_notes` (the owner's switch, off by default). Queued at the weekend through the outbox, one note per
 * guardian, week and channel, covering each child the guardian may hear about; opt-outs, the homework area and quiet
 * hours are checked when it is queued and again when it is sent. The same items make the portal's "this week's
 * learning" card.
 */
const wl = schema.weeklyLearningNotes;
export const LEARNING_NOTE_FLAG = "education.parent_notes" as const;
const MAX_ITEMS = 40;

/** Monday of the week of `day` (yyyy-mm-dd). */
export function weekStartOf(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const dow = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay(); // 0 Sunday
  return shiftDay(day, -((dow + 6) % 7));
}

type Row = {
  student_id: string;
  student_name: string;
  subject: string;
  concept: string;
  tip_en: string | null;
  tip_hi: string | null;
};

/**
 * What was taught from `from` to `to` (inclusive) in the current classes and batches of these students' active
 * enrollments that staff left visible to guardians. One line per student, subject and concept.
 */
export async function learningBetween(
  db: DbExecutor,
  tenantId: string,
  from: string,
  to: string,
  studentIds: string[] | null,
): Promise<Map<string, LearningNoteItem[]>> {
  const only =
    studentIds === null
      ? sql``
      : studentIds.length
        ? sql`and e.student_id in (${sql.join(
            studentIds.map((id) => sql`${id}::uuid`),
            sql`, `,
          )})`
        : sql`and false`;
  const rows = await db.execute<Row>(sql`
    with groups as (
      select e.student_id, e.branch_program_id, p.section_id, null::uuid as batch_id
      from student_enrollments e
      join enrollment_placements p on p.tenant_id = e.tenant_id and p.enrollment_id = e.id and p.ended_at is null
      where e.tenant_id = ${tenantId} and e.status = 'active' and e.visible_to_guardians ${only}
      union all
      select e.student_id, e.branch_program_id, null::uuid, b.batch_id
      from student_enrollments e
      join enrollment_batch_assignments b on b.tenant_id = e.tenant_id and b.enrollment_id = e.id and b.ended_at is null
      where e.tenant_id = ${tenantId} and e.status = 'active' and e.visible_to_guardians ${only}
    ), taught as (
      select distinct on (g.student_id, x.concept_id) g.student_id, x.concept_id, r.subject_id, r.taught_on
      from groups g
      join lesson_records r on r.tenant_id = ${tenantId} and r.branch_program_id = g.branch_program_id
        and (r.section_id = g.section_id or r.batch_id = g.batch_id)
        and r.status <> 'draft' and r.taught_on between ${from}::date and ${to}::date
      join lesson_concepts x on x.tenant_id = r.tenant_id and x.record_id = r.id and x.record_version = r.version
        and x.concept_id is not null and x.review_status = 'accepted'
      order by g.student_id, x.concept_id, r.taught_on
    )
    select t.student_id, s.full_name as student_name, sub.name as subject, k.title as concept,
      en.tip as tip_en, hi.tip as tip_hi
    from taught t
    join students s on s.tenant_id = ${tenantId} and s.id = t.student_id
    join concepts k on k.tenant_id = ${tenantId} and k.id = t.concept_id and k.archived_at is null
    join subjects sub on sub.tenant_id = ${tenantId} and sub.id = t.subject_id
    left join home_tips en on en.tenant_id = ${tenantId} and en.concept_id = t.concept_id and en.language = 'en'
    left join home_tips hi on hi.tenant_id = ${tenantId} and hi.concept_id = t.concept_id and hi.language = 'hi'
    order by s.full_name, t.student_id, sub.name, t.taught_on, k.title`);
  const out = new Map<string, LearningNoteItem[]>();
  for (const r of rows.rows) {
    const list = out.get(r.student_id) ?? [];
    list.push({
      child: r.student_name,
      subject: r.subject,
      concept: r.concept,
      tipEn: r.tip_en ?? "",
      tipHi: r.tip_hi ?? "",
    });
    out.set(r.student_id, list);
  }
  return out;
}

export type QueueResult = { queued: number; skipped: number; already: number };

/**
 * Background job: at the weekend (Saturday or Sunday, institute time), for each institute with the note switched on,
 * make this week's note for every guardian with at least one child taught something, on each channel. A guardian whose
 * every child is skipped (opt-out, area not shared, channel off for them) is recorded as skipped with the reason; the
 * institute's own channel switch being off records nothing. Never twice for a guardian, week and channel.
 */
export async function queueWeeklyLearningNotes(
  db: Database,
  now: Date = new Date(),
): Promise<QueueResult> {
  const result: QueueResult = { queued: 0, skipped: 0, already: 0 };
  const institutes = await db.execute<{ tenant_id: string; today: string }>(
    sql`
    select f.tenant_id,
      ((${now.toISOString()}::timestamptz at time zone coalesce(ts.timezone, 'UTC'))::date)::text as today
    from institute_feature_flags f
    join institute_feature_flags l on l.tenant_id = f.tenant_id and l.key = 'education.lessons' and l.enabled
    left join tenant_settings ts on ts.tenant_id = f.tenant_id
    where f.key = ${LEARNING_NOTE_FLAG} and f.enabled`,
  );
  for (const inst of institutes.rows) {
    const [y, m, d] = inst.today.split("-").map(Number);
    const dow = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
    if (dow !== 6 && dow !== 0) continue;
    const week = weekStartOf(inst.today);
    const byStudent = await learningBetween(
      db,
      inst.tenant_id,
      week,
      inst.today,
      null,
    );
    for (const channel of ["whatsapp", "email"] as NotificationChannel[]) {
      const perGuardian = new Map<
        string,
        { send: string[]; skip: string | null; students: string[] }
      >();
      for (const studentId of byStudent.keys()) {
        const checks = await checkRecipients(db, {
          tenantId: inst.tenant_id,
          studentId,
          event: "learning_note",
          channel,
          at: now,
        });
        for (const c of checks) {
          const g = perGuardian.get(c.guardianId) ?? {
            send: [],
            skip: null,
            students: [],
          };
          g.students.push(studentId);
          if (c.decision.kind !== "skip") g.send.push(studentId);
          else g.skip ??= c.reason;
          perGuardian.set(c.guardianId, g);
        }
      }
      for (const [guardianId, g] of perGuardian) {
        if (!g.send.length && g.skip === "institute_off") continue;
        const children = g.send.length ? g.send : g.students;
        const items = children
          .flatMap((s) => byStudent.get(s) ?? [])
          .slice(0, MAX_ITEMS);
        if (!items.length) continue;
        await db.transaction(async (tx) => {
          const [existing] = await tx
            .select({ id: wl.id })
            .from(wl)
            .where(
              and(
                eq(wl.tenantId, inst.tenant_id),
                eq(wl.guardianId, guardianId),
                eq(wl.weekStart, week),
                eq(wl.channel, channel),
              ),
            );
          if (existing) {
            result.already += 1;
            return;
          }
          const id = randomUUID();
          const job = g.send.length
            ? await enqueueJob(tx, {
                tenantId: inst.tenant_id,
                event: "learning_note",
                channel,
                resourceType: "weekly_learning_note",
                resourceId: id,
                idempotencyKey: `learning_note:${week}:${guardianId}`,
                createdByUserId: null,
              })
            : null;
          await tx.insert(wl).values({
            id,
            tenantId: inst.tenant_id,
            studentId: children[0]!,
            guardianId,
            weekStart: week,
            channel,
            items,
            status: job ? "queued" : "skipped",
            skipReason: job ? null : g.skip,
            jobId: job?.id ?? null,
          });
          await writeAuditLog(tx, {
            tenantId: inst.tenant_id,
            actorUserId: null,
            source: "script",
            action: job ? "learning_note.queued" : "learning_note.skipped",
            resourceType: "weekly_learning_note",
            resourceId: id,
            newValues: {
              week,
              channel,
              children: new Set(items.map((i) => i.child)).size,
              items: items.length,
              reason: job ? null : g.skip,
            },
            requestId: null,
          });
          if (job) result.queued += 1;
          else result.skipped += 1;
        });
      }
    }
  }
  return result;
}
