import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type { ShownWorkStatus, WorkKind, WorkSource } from "@/lib/db/schema";
import { writeAuditLog } from "@/modules/audit";
import {
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import { shiftDay } from "@/modules/attendance/sessions";
import { canTeachGroup, institutionToday } from "@/modules/staff";
import { currentGroups, FLAG } from "./statuses";

/**
 * A student's learning history (Phase 69, ADR-0074): a dated list of what happened, never a score.
 *
 * - Staff (`students.learning_history`): teachers only for students in a group they teach now; reviewers
 *   (`homework.review`) for their branches. Every look is audited.
 * - Families and the student themself: their own, without lessons' teacher notes, observations or staff notes. The
 *   portals decide who the student is; these functions are given it.
 *
 * Statuses stay their own: "excused" is not a failure, "not recorded" is what no record means.
 */
export type HistoryEntry = {
  on: string;
  kind: WorkKind | "lesson" | "practice" | "observation";
  subject: string | null;
  title: string;
  status: ShownWorkStatus | null;
  source: WorkSource | null;
  /** What the student or family wrote when handing in. */
  note: string;
  /** The teacher's comment (families see it). */
  comment: string;
  excusedReason: string | null;
  /** Staff only. */
  internalNote?: string;
  /** Observations: context ("worked on paper") and the earlier notes this one corrects, newest first. */
  context?: string;
  corrects?: { note: string; reason: string }[];
  withdrawn?: string | null;
  itemId?: string;
  enrollmentId: string;
};

export type History = {
  student: { id: string; fullName: string };
  from: string;
  to: string;
  subjectId: string | null;
  /** When "since the previous class" was asked: that class's date, or null when there was none. */
  since: { lessonOn: string | null } | null;
  subjects: { id: string; name: string }[];
  entries: HistoryEntry[];
};

export const historyFilterSchema = z.object({
  subjectId: z.uuid().optional().catch(undefined),
  from: z.iso.date().optional().catch(undefined),
  to: z.iso.date().optional().catch(undefined),
  /** From the previous class of this subject (needs subjectId). */
  since: z.literal("last_class").optional().catch(undefined),
});
export type HistoryFilter = z.input<typeof historyFilterSchema>;

const DEFAULT_DAYS = 60;
const MAX_DAYS = 400;
const idSchema = z.uuid();

type Scope = {
  tenantId: string;
  studentId: string;
  fullName: string;
  enrollmentIds: string[];
  staff: boolean;
};

/**
 * May this staff member follow this student? Their enrollments in the person's branches (active or completed), or null.
 * Reviewers (`homework.review`) see students in their branches; anyone else only a student in a group they teach now.
 * The caller checks its own permission first. Used by the history and the growth profile (Phase 70).
 */
export async function staffMayFollowStudent(
  db: Database,
  context: AccessContext,
  studentId: string,
): Promise<{
  fullName: string;
  enrollments: { id: string; branchId: string; status: string }[];
} | null> {
  if (!idSchema.safeParse(studentId).success) return null;
  const st = schema.students;
  const en = schema.studentEnrollments;
  const [student] = await db
    .select({ id: st.id, fullName: st.fullName })
    .from(st)
    .where(and(eq(st.tenantId, context.tenantId), eq(st.id, studentId)));
  if (!student) return null;
  const enrollments = (
    await db
      .select({ id: en.id, branchId: en.branchId, status: en.status })
      .from(en)
      .where(
        and(
          eq(en.tenantId, context.tenantId),
          eq(en.studentId, studentId),
          inArray(en.status, ["active", "completed"]),
        ),
      )
  ).filter((e) => canAccessBranch(context, e.branchId));
  if (enrollments.length === 0) return null;
  if (!can(context, "homework.review")) {
    // A teacher: only a student in a group they teach now.
    const groups = await currentGroups(
      db,
      context.tenantId,
      enrollments.filter((e) => e.status === "active").map((e) => e.id),
    );
    let teaches = false;
    for (const g of [
      ...groups.sectionIds.map((sectionId) => ({ sectionId })),
      ...groups.batchIds.map((batchId) => ({ batchId })),
    ])
      if (await canTeachGroup(db, context, g)) {
        teaches = true;
        break;
      }
    if (!teaches) return null;
  }
  return { fullName: student.fullName, enrollments };
}

/** Staff: the student's history, or null when the person may not see it. Audited. */
export async function getLearningHistory(
  db: Database,
  context: AccessContext,
  studentId: string,
  filter: HistoryFilter = {},
): Promise<History | null> {
  if (!can(context, "students.learning_history")) return null;
  if (!(await isFeatureEnabled(db, context.tenantId, FLAG))) return null;
  const follow = await staffMayFollowStudent(db, context, studentId);
  if (!follow) return null;
  const student = { fullName: follow.fullName };
  const enrollments = follow.enrollments;
  const history = await buildHistory(
    db,
    {
      tenantId: context.tenantId,
      studentId,
      fullName: student.fullName,
      enrollmentIds: enrollments.map((e) => e.id),
      staff: true,
    },
    filter,
  );
  await writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action: "students.learning_history_viewed",
    resourceType: "student",
    resourceId: studentId,
    newValues: {
      from: history.from,
      to: history.to,
      subject: history.subjectId,
    },
    requestId: context.requestId ?? null,
  });
  return history;
}

/**
 * The family's or the student's own view. NOT permission-checked: called only by the portals, which take the student
 * from the session (the student's own record, or a guardian link that allows homework).
 */
export async function familyLearningHistory(
  db: Database,
  tenantId: string,
  studentId: string,
  filter: HistoryFilter = {},
): Promise<History | null> {
  if (!(await isFeatureEnabled(db, tenantId, FLAG))) return null;
  const st = schema.students;
  const en = schema.studentEnrollments;
  const [student] = await db
    .select({ id: st.id, fullName: st.fullName })
    .from(st)
    .where(and(eq(st.tenantId, tenantId), eq(st.id, studentId)));
  if (!student) return null;
  const enrollments = await db
    .select({ id: en.id })
    .from(en)
    .where(
      and(
        eq(en.tenantId, tenantId),
        eq(en.studentId, studentId),
        eq(en.status, "active"),
      ),
    );
  if (enrollments.length === 0) return null;
  return buildHistory(
    db,
    {
      tenantId,
      studentId,
      fullName: student.fullName,
      enrollmentIds: enrollments.map((e) => e.id),
      staff: false,
    },
    filter,
  );
}

async function buildHistory(
  db: Database,
  scope: Scope,
  filterInput: HistoryFilter,
): Promise<History> {
  const filter = historyFilterSchema.parse(filterInput);
  const { tenantId, enrollmentIds } = scope;
  const today = await institutionToday(db, tenantId);
  const groups = await currentGroups(db, tenantId, enrollmentIds);
  const lr = schema.lessonRecords;
  const sub = schema.subjects;
  const groupMatch = (table: {
    sectionId: AnyPgColumn;
    batchId: AnyPgColumn;
  }) =>
    or(
      groups.sectionIds.length
        ? inArray(table.sectionId, groups.sectionIds)
        : sql`false`,
      groups.batchIds.length
        ? inArray(table.batchId, groups.batchIds)
        : sql`false`,
    );

  let to = filter.to && filter.to <= today ? filter.to : today;
  let from = filter.from ?? shiftDay(to, -DEFAULT_DAYS);
  if (from > to) [from, to] = [to, from];
  if (from < shiftDay(to, -MAX_DAYS)) from = shiftDay(to, -MAX_DAYS);
  const subjectId = filter.subjectId ?? null;

  let since: History["since"] = null;
  if (filter.since === "last_class" && subjectId) {
    // The previous class of this subject, before today: everything recorded from that day on.
    const [previous] = await db
      .select({ on: lr.taughtOn })
      .from(lr)
      .where(
        and(
          eq(lr.tenantId, tenantId),
          eq(lr.subjectId, subjectId),
          groupMatch(lr),
          sql`${lr.status} in ('confirmed', 'corrected')`,
          lt(lr.taughtOn, today),
        ),
      )
      .orderBy(desc(lr.taughtOn))
      .limit(1);
    since = { lessonOn: previous?.on ?? null };
    if (previous) {
      from = previous.on;
      to = today;
    }
  }

  const entries: HistoryEntry[] = [];
  const enrollmentForGroup = enrollmentIds[0]!;

  // Lessons taught to the student's groups (staff: the teacher's note; families do not get lessons here).
  if (scope.staff) {
    const lessons = await db
      .select({
        on: lr.taughtOn,
        note: lr.originalNote,
        subjectId: lr.subjectId,
        subject: sub.name,
      })
      .from(lr)
      .innerJoin(
        sub,
        and(eq(sub.tenantId, lr.tenantId), eq(sub.id, lr.subjectId)),
      )
      .where(
        and(
          eq(lr.tenantId, tenantId),
          groupMatch(lr),
          sql`${lr.status} in ('confirmed', 'corrected')`,
          gte(lr.taughtOn, from),
          lte(lr.taughtOn, to),
          subjectId ? eq(lr.subjectId, subjectId) : undefined,
        ),
      )
      .orderBy(desc(lr.taughtOn));
    for (const l of lessons) {
      entries.push({
        on: l.on,
        kind: "lesson",
        subject: l.subject,
        title: l.note,
        status: null,
        source: null,
        note: "",
        comment: "",
        excusedReason: null,
        enrollmentId: enrollmentForGroup,
      });
    }
  }

  // Homework set for the student's groups, with this student's status, or "not recorded".
  const li = schema.learningItems;
  const ra = schema.resourceAssignments;
  const rec = schema.studentActivityRecords;
  const homework = await db
    .selectDistinctOn([li.id], {
      id: li.id,
      title: li.title,
      publishedAt: li.publishedAt,
      dueOn: li.dueOn,
      subjectId: li.subjectId,
      subject: sub.name,
    })
    .from(li)
    .innerJoin(ra, and(eq(ra.tenantId, li.tenantId), eq(ra.itemId, li.id)))
    .leftJoin(sub, and(eq(sub.tenantId, li.tenantId), eq(sub.id, li.subjectId)))
    .where(
      and(
        eq(li.tenantId, tenantId),
        eq(li.kind, "homework"),
        eq(li.status, "published"),
        groupMatch(ra),
        sql`${li.publishedAt} >= ${from}::date - interval '1 day'`,
        sql`${li.publishedAt} < ${to}::date + interval '2 days'`,
        subjectId ? eq(li.subjectId, subjectId) : undefined,
      ),
    )
    .orderBy(li.id);
  const records = await db
    .select()
    .from(rec)
    .where(
      and(
        eq(rec.tenantId, tenantId),
        inArray(rec.enrollmentId, enrollmentIds),
        or(
          homework.length
            ? inArray(
                rec.learningItemId,
                homework.map((h) => h.id),
              )
            : sql`false`,
          and(
            sql`${rec.kind} <> 'homework'`,
            gte(rec.assignedOn, from),
            lte(rec.assignedOn, to),
            subjectId ? eq(rec.subjectId, subjectId) : undefined,
          ),
        ),
      ),
    );
  const byItem = new Map(
    records.filter((r) => r.learningItemId).map((r) => [r.learningItemId!, r]),
  );
  for (const h of homework) {
    const on = await institutionToday(
      db,
      tenantId,
      h.publishedAt ?? new Date(),
    );
    if (on < from || on > to) continue;
    const r = byItem.get(h.id);
    entries.push({
      on,
      kind: "homework",
      subject: h.subject,
      title: h.title,
      status: r?.status ?? "not_recorded",
      source: r?.source ?? null,
      note: r?.note ?? "",
      comment: r?.teacherComment ?? "",
      excusedReason: r?.excusedReason ?? null,
      ...(scope.staff ? { internalNote: r?.internalNote ?? "" } : {}),
      itemId: h.id,
      enrollmentId: r?.enrollmentId ?? enrollmentForGroup,
    });
  }
  for (const r of records.filter((x) => x.kind !== "homework")) {
    entries.push({
      on: r.assignedOn,
      kind: r.kind,
      subject: null,
      title: r.title,
      status: r.status,
      source: r.source,
      note: r.note,
      comment: r.teacherComment,
      excusedReason: r.excusedReason,
      ...(scope.staff ? { internalNote: r.internalNote } : {}),
      enrollmentId: r.enrollmentId,
    });
  }

  // Practice: the attempts already recorded (Phase 62), not copied.
  const at = schema.studentAttempts;
  const la = schema.learningActivities;
  const co = schema.concepts;
  const attempts = await db
    .select({
      startedAt: at.startedAt,
      status: at.status,
      title: la.title,
      subjectId: co.subjectId,
      subject: sub.name,
      enrollmentId: at.enrollmentId,
    })
    .from(at)
    .innerJoin(la, and(eq(la.tenantId, at.tenantId), eq(la.id, at.activityId)))
    .innerJoin(co, and(eq(co.tenantId, la.tenantId), eq(co.id, la.conceptId)))
    .innerJoin(
      sub,
      and(eq(sub.tenantId, co.tenantId), eq(sub.id, co.subjectId)),
    )
    .where(
      and(
        eq(at.tenantId, tenantId),
        inArray(at.enrollmentId, enrollmentIds),
        sql`${at.startedAt} >= ${from}::date - interval '1 day'`,
        sql`${at.startedAt} < ${to}::date + interval '2 days'`,
        subjectId ? eq(co.subjectId, subjectId) : undefined,
      ),
    )
    .orderBy(desc(at.startedAt));
  for (const a of attempts) {
    const on = await institutionToday(db, tenantId, a.startedAt);
    if (on < from || on > to) continue;
    entries.push({
      on,
      kind: "practice",
      subject: a.subject,
      title: a.title,
      status: a.status === "submitted" ? "submitted" : "pending",
      source: "automatically_checked",
      note: "",
      comment: "",
      excusedReason: null,
      enrollmentId: a.enrollmentId,
    });
  }

  // Teacher observations (staff only), with the notes each one corrected.
  if (scope.staff) {
    const ob = schema.teacherObservations;
    const all = await db
      .select({
        id: ob.id,
        on: ob.observedOn,
        note: ob.note,
        context: ob.context,
        corrects: ob.correctsObservationId,
        withdrawnAt: ob.withdrawnAt,
        withdrawReason: ob.withdrawReason,
        enrollmentId: ob.enrollmentId,
        subjectId: co.subjectId,
        subject: sub.name,
      })
      .from(ob)
      .leftJoin(co, and(eq(co.tenantId, ob.tenantId), eq(co.id, ob.conceptId)))
      .leftJoin(
        sub,
        and(eq(sub.tenantId, co.tenantId), eq(sub.id, co.subjectId)),
      )
      .where(
        and(
          eq(ob.tenantId, tenantId),
          inArray(ob.enrollmentId, enrollmentIds),
          gte(ob.observedOn, from),
          lte(ob.observedOn, to),
          subjectId ? eq(co.subjectId, subjectId) : undefined,
        ),
      )
      .orderBy(desc(ob.observedOn), asc(ob.createdAt));
    const byId = new Map(all.map((o) => [o.id, o]));
    const corrected = new Set(all.map((o) => o.corrects).filter(Boolean));
    for (const o of all) {
      if (corrected.has(o.id)) continue; // shown inside the correction that replaced it
      const chain: { note: string; reason: string }[] = [];
      for (
        let prev = o.corrects ? byId.get(o.corrects) : undefined;
        prev;
        prev = prev.corrects ? byId.get(prev.corrects) : undefined
      )
        chain.push({ note: prev.note, reason: prev.withdrawReason ?? "" });
      entries.push({
        on: o.on,
        kind: "observation",
        subject: o.subject,
        title: o.note,
        status: null,
        source: "teacher_observation",
        note: "",
        comment: "",
        excusedReason: null,
        context: o.context,
        corrects: chain,
        withdrawn: o.withdrawnAt ? (o.withdrawReason ?? "") : null,
        enrollmentId: o.enrollmentId,
      });
    }
  }

  const order: Record<HistoryEntry["kind"], number> = {
    lesson: 0,
    homework: 1,
    class_activity: 2,
    reading: 3,
    project: 4,
    practice: 5,
    observation: 6,
  };
  entries.sort((a, b) =>
    a.on === b.on ? order[a.kind] - order[b.kind] : a.on < b.on ? 1 : -1,
  );
  // Subjects to filter by: those of the student's groups' lessons and homework (whatever the filter).
  const [lessonSubjects, itemSubjects] = await Promise.all([
    db
      .selectDistinct({ id: lr.subjectId })
      .from(lr)
      .where(and(eq(lr.tenantId, tenantId), groupMatch(lr))),
    db
      .selectDistinct({ id: li.subjectId })
      .from(li)
      .innerJoin(ra, and(eq(ra.tenantId, li.tenantId), eq(ra.itemId, li.id)))
      .where(and(eq(li.tenantId, tenantId), groupMatch(ra))),
  ]);
  const subjectIds = [
    ...new Set(
      [...lessonSubjects, ...itemSubjects]
        .map((r) => r.id)
        .filter((x): x is string => !!x),
    ),
  ];
  const subjects = subjectIds.length
    ? await db
        .select({ id: sub.id, name: sub.name })
        .from(sub)
        .where(and(eq(sub.tenantId, tenantId), inArray(sub.id, subjectIds)))
        .orderBy(asc(sub.name))
    : [];
  return {
    student: { id: scope.studentId, fullName: scope.fullName },
    from,
    to,
    subjectId,
    since,
    subjects,
    entries,
  };
}
