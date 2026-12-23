import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { schema, type Database } from "@/lib/db";
import type { AccessContext } from "@/modules/identity-access/policy";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import { getAttendanceSheet } from "./sessions";

/**
 * The attendance student card (Phase 68, continuity Phase 1). Read by the browser AFTER the register is on screen,
 * from its own route, so a slow or failed card never touches marking (docs/development/attendance-contract.md).
 *
 * - Who: exactly who may read the register (`getAttendanceSheet`); only students on that register are returned.
 * - What: reliable existing facts only. For the class: the last confirmed lesson taught to it on or before the
 *   register's date and the latest homework set for it. For each student (detailed mode): the latest teacher
 *   observation of the last 30 days that was not withdrawn. No score, rank or label.
 * - How: one batched read per register (three queries, whatever the class size).
 */
export type CardMode = "compact" | "detailed";

export type RegisterCards = {
  mode: CardMode;
  lastLesson: { taughtOn: string; subject: string; note: string } | null;
  homework: {
    title: string;
    subject: string | null;
    dueOn: string | null;
  } | null;
  students: {
    enrollmentId: string;
    studentId: string;
    observation: { observedOn: string; note: string } | null;
  }[];
};

const NOTE_LENGTH = 140;
const short = (text: string) =>
  text.length > NOTE_LENGTH ? `${text.slice(0, NOTE_LENGTH - 1)}…` : text;

export async function cardMode(
  db: Database,
  tenantId: string,
): Promise<CardMode | null> {
  if (!(await isFeatureEnabled(db, tenantId, "attendance.card"))) return null;
  return (await isFeatureEnabled(db, tenantId, "attendance.card_detailed"))
    ? "detailed"
    : "compact";
}

export async function getRegisterCards(
  db: Database,
  context: AccessContext,
  sessionId: string,
): Promise<RegisterCards | null> {
  const mode = await cardMode(db, context.tenantId);
  if (!mode) return null;
  const sheet = await getAttendanceSheet(db, context, sessionId);
  if (!sheet) return null;
  const [kind, groupId] = sheet.groupKey.split(":") as [
    "section" | "batch",
    string,
  ];
  const lr = schema.lessonRecords;
  const li = schema.learningItems;
  const ra = schema.resourceAssignments;
  const sub = schema.subjects;

  const groupMatch =
    kind === "section" ? eq(lr.sectionId, groupId) : eq(lr.batchId, groupId);
  const [lesson] = await db
    .select({ taughtOn: lr.taughtOn, note: lr.originalNote, subject: sub.name })
    .from(lr)
    .innerJoin(
      sub,
      and(eq(sub.tenantId, lr.tenantId), eq(sub.id, lr.subjectId)),
    )
    .where(
      and(
        eq(lr.tenantId, context.tenantId),
        groupMatch,
        sql`${lr.status} in ('confirmed', 'corrected')`,
        sql`${lr.taughtOn} <= ${sheet.sessionDate}`,
      ),
    )
    .orderBy(desc(lr.taughtOn), desc(lr.createdAt))
    .limit(1);

  const [homework] = await db
    .select({ title: li.title, dueOn: li.dueOn, subject: sub.name })
    .from(li)
    .innerJoin(
      ra,
      and(
        eq(ra.tenantId, li.tenantId),
        eq(ra.itemId, li.id),
        kind === "section"
          ? eq(ra.sectionId, groupId)
          : eq(ra.batchId, groupId),
      ),
    )
    .leftJoin(sub, and(eq(sub.tenantId, li.tenantId), eq(sub.id, li.subjectId)))
    .where(
      and(
        eq(li.tenantId, context.tenantId),
        eq(li.kind, "homework"),
        eq(li.status, "published"),
        sql`${li.publishedAt}::date <= ${sheet.sessionDate}::date`,
      ),
    )
    .orderBy(desc(li.publishedAt))
    .limit(1);

  const enrollmentIds = sheet.rows.map((r) => r.enrollmentId);
  const observations = new Map<string, { observedOn: string; note: string }>();
  if (mode === "detailed" && enrollmentIds.length) {
    const ob = schema.teacherObservations;
    const rows = await db
      .selectDistinctOn([ob.enrollmentId], {
        enrollmentId: ob.enrollmentId,
        observedOn: ob.observedOn,
        note: ob.note,
      })
      .from(ob)
      .where(
        and(
          eq(ob.tenantId, context.tenantId),
          inArray(ob.enrollmentId, enrollmentIds),
          isNull(ob.withdrawnAt),
          sql`${ob.observedOn} between (${sheet.sessionDate}::date - 30) and ${sheet.sessionDate}::date`,
        ),
      )
      .orderBy(ob.enrollmentId, desc(ob.observedOn), desc(ob.createdAt));
    for (const r of rows)
      observations.set(r.enrollmentId, {
        observedOn: r.observedOn,
        note: short(r.note),
      });
  }

  return {
    mode,
    lastLesson: lesson
      ? {
          taughtOn: lesson.taughtOn,
          subject: lesson.subject,
          note: short(lesson.note),
        }
      : null,
    homework: homework
      ? {
          title: homework.title,
          subject: homework.subject,
          dueOn: homework.dueOn,
        }
      : null,
    students: sheet.rows.map((r) => ({
      enrollmentId: r.enrollmentId,
      studentId: r.studentId,
      observation: observations.get(r.enrollmentId) ?? null,
    })),
  };
}
