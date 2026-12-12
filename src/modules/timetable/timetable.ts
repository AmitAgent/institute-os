import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type { TimetableSlotStatus } from "@/lib/db/schema";
import { loadAttendanceGroup } from "@/modules/attendance/sessions";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  assertCan,
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import {
  canTeachGroup,
  institutionToday,
  listMyTeacherAssignments,
} from "@/modules/staff";
import {
  findConflicts,
  type ConflictReason,
  type SlotForCheck,
} from "./conflicts";

/**
 * Classrooms, periods and the weekly timetable (Phase 24A.1, ADR-0031).
 *
 * Planning (`timetable.manage`, principal and coordinators) happens in the planner's branches. A slot's teacher must
 * hold a current teaching assignment for that class or batch (and for its subject, unless class teacher). Publishing
 * a class's or batch's drafts is refused while ANY clash exists with published slots (same teacher in any branch,
 * same room, same group) or among the drafts; the database refuses it too. Reading: planners in the branch, and
 * teachers of the group (`timetable.read`).
 */
const slot = schema.timetableSlots;
const room = schema.classrooms;
const period = schema.timetableSessions;
const st = schema.staff;
const ta = schema.teacherAssignments;
const subj = schema.subjects;
const sec = schema.schoolSections;
const cls = schema.schoolClasses;
const bat = schema.coachingBatches;
const course = schema.coachingCourses;

export class TimetableNotFoundError extends Error {
  constructor() {
    super(
      "That class, batch, room, period or slot was not found, or is outside your branches.",
    );
    this.name = "TimetableNotFoundError";
  }
}
export class TimetableTeacherUnassignedError extends Error {
  constructor() {
    super(
      "That teacher is not assigned to teach this class or batch (or this subject). Assign them first under Academics.",
    );
    this.name = "TimetableTeacherUnassignedError";
  }
}
export class TimetableConflictError extends Error {
  constructor(public readonly clashes: string[]) {
    super(
      `Cannot publish: ${clashes.length} clash${clashes.length === 1 ? "" : "es"}. ${clashes.join(" ")}`,
    );
    this.name = "TimetableConflictError";
  }
}
export class TimetableStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TimetableStateError";
  }
}

const idSchema = z.uuid();
const timeSchema = z
  .string()
  .trim()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time such as 08:40.");
const nameSchema = (max: number) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : v),
    z
      .string()
      .min(1, "Enter a name.")
      .max(max, `Keep the name to ${max} characters.`),
  );

export type TimetableGroup = { sectionId: string } | { batchId: string };
export const groupSchema = z.union([
  z.object({ sectionId: idSchema }),
  z.object({ batchId: idSchema }),
]);
export const timetableGroupKey = (g: TimetableGroup) =>
  "sectionId" in g ? `section:${g.sectionId}` : `batch:${g.batchId}`;
export function parseTimetableGroupKey(value: string): TimetableGroup | null {
  const [kind, id] = value.split(":");
  if (!idSchema.safeParse(id).success) return null;
  if (kind === "section") return { sectionId: id! };
  if (kind === "batch") return { batchId: id! };
  return null;
}

const audit = (
  db: DbExecutor,
  context: AccessContext,
  action: string,
  type: string,
  id: string,
  values: Record<string, unknown> = {},
) =>
  writeAuditLog(db, {
    tenantId: context.tenantId,
    actorUserId: context.userId,
    source: "app",
    action,
    resourceType: type,
    resourceId: id,
    newValues: values,
    requestId: context.requestId ?? null,
  });

function assertBranch(context: AccessContext, branchId: string) {
  assertCan(context, "timetable.manage");
  if (!canAccessBranch(context, branchId)) throw new TimetableNotFoundError();
}

// ---------------------------------------------------------------- classrooms and periods

export const classroomSchema = z.object({
  branchId: idSchema,
  name: nameSchema(60),
  capacity: z
    .preprocess(
      (v) => (v === "" || v === undefined ? null : Number(v)),
      z.number().int().min(1).max(1000).nullable(),
    )
    .default(null),
});

export async function createClassroom(
  db: Database,
  context: AccessContext,
  input: z.input<typeof classroomSchema>,
): Promise<{ id: string }> {
  const data = classroomSchema.parse(input);
  assertBranch(context, data.branchId);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(room)
      .values({ tenantId: context.tenantId, ...data })
      .returning({ id: room.id });
    await audit(tx, context, "classroom.created", "classroom", row!.id, data);
    return { id: row!.id };
  });
}

export const periodSchema = z
  .object({
    branchId: idSchema,
    name: nameSchema(40),
    startsAt: timeSchema,
    endsAt: timeSchema,
  })
  .refine((p) => p.endsAt > p.startsAt, {
    path: ["endsAt"],
    message: "The end must be after the start.",
  });

export async function createPeriod(
  db: Database,
  context: AccessContext,
  input: z.input<typeof periodSchema>,
): Promise<{ id: string }> {
  const data = periodSchema.parse(input);
  assertBranch(context, data.branchId);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(period)
      .values({ tenantId: context.tenantId, ...data })
      .returning({ id: period.id });
    await audit(
      tx,
      context,
      "timetable_period.created",
      "timetable_period",
      row!.id,
      data,
    );
    return { id: row!.id };
  });
}

export type Choice = { value: string; label: string };

/** Rooms and periods of a branch, for the editor. */
export async function listBranchTimetableSetup(
  db: Database,
  context: AccessContext,
  branchId: string,
): Promise<{
  rooms: Choice[];
  periods: (Choice & { startsAt: string; endsAt: string })[];
}> {
  assertCan(context, "timetable.read");
  if (
    !idSchema.safeParse(branchId).success ||
    !canAccessBranch(context, branchId)
  )
    return { rooms: [], periods: [] };
  const rooms = await db
    .select({ value: room.id, label: room.name })
    .from(room)
    .where(
      and(
        eq(room.tenantId, context.tenantId),
        eq(room.branchId, branchId),
        isNull(room.archivedAt),
      ),
    )
    .orderBy(asc(room.name));
  const periods = await db
    .select({
      value: period.id,
      label: period.name,
      startsAt: period.startsAt,
      endsAt: period.endsAt,
    })
    .from(period)
    .where(
      and(
        eq(period.tenantId, context.tenantId),
        eq(period.branchId, branchId),
        isNull(period.archivedAt),
      ),
    )
    .orderBy(asc(period.startsAt));
  return {
    rooms,
    periods: periods.map((p) => ({
      ...p,
      startsAt: p.startsAt.slice(0, 5),
      endsAt: p.endsAt.slice(0, 5),
    })),
  };
}

// ---------------------------------------------------------------- slots

export const slotSchema = z
  .object({
    group: groupSchema,
    weekday: z.coerce
      .number()
      .int()
      .min(1, "Choose a day.")
      .max(7, "Choose a day."),
    periodId: z
      .preprocess((v) => (v === "" ? null : v), idSchema.nullable().optional())
      .transform((v) => v ?? null),
    startsAt: z.preprocess(
      (v) => (v === "" ? undefined : v),
      timeSchema.optional(),
    ),
    endsAt: z.preprocess(
      (v) => (v === "" ? undefined : v),
      timeSchema.optional(),
    ),
    subjectId: z
      .preprocess((v) => (v === "" ? null : v), idSchema.nullable().optional())
      .transform((v) => v ?? null),
    staffId: z
      .preprocess((v) => (v === "" ? null : v), idSchema.nullable().optional())
      .transform((v) => v ?? null),
    classroomId: z
      .preprocess((v) => (v === "" ? null : v), idSchema.nullable().optional())
      .transform((v) => v ?? null),
  })
  .superRefine((s, ctx) => {
    if (s.periodId) return;
    if (!s.startsAt || !s.endsAt)
      ctx.addIssue({
        code: "custom",
        path: ["startsAt"],
        message: "Choose a period, or enter the start and end.",
      });
    else if (s.endsAt <= s.startsAt)
      ctx.addIssue({
        code: "custom",
        path: ["endsAt"],
        message: "The end must be after the start.",
      });
  });
export type SlotInput = z.input<typeof slotSchema>;

/** Does this staff member hold a current assignment for the group (and the subject, unless class teacher)? */
async function staffTeaches(
  db: DbExecutor,
  tenantId: string,
  staffId: string,
  group: TimetableGroup,
  subjectId: string | null,
  day: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: ta.id })
    .from(ta)
    .innerJoin(st, and(eq(st.tenantId, ta.tenantId), eq(st.id, ta.staffId)))
    .where(
      and(
        eq(ta.tenantId, tenantId),
        eq(ta.staffId, staffId),
        isNull(st.archivedAt),
        ne(st.employmentStatus, "left"),
        "sectionId" in group
          ? eq(ta.sectionId, group.sectionId)
          : eq(ta.batchId, group.batchId),
        lte(ta.startsOn, day),
        or(isNull(ta.endsOn), gte(ta.endsOn, day)),
        subjectId === null
          ? undefined
          : or(eq(ta.kind, "class_teacher"), eq(ta.subjectId, subjectId)),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Adds a draft slot to a class or batch. Needs `timetable.manage` in the group's branch. */
export async function addDraftSlot(
  db: Database,
  context: AccessContext,
  input: SlotInput,
): Promise<{ id: string }> {
  assertCan(context, "timetable.manage");
  const data = slotSchema.parse(input);
  const info = await loadAttendanceGroup(db, context.tenantId, data.group);
  if (!info || !canAccessBranch(context, info.branchId))
    throw new TimetableNotFoundError();
  let startsAt = data.startsAt;
  let endsAt = data.endsAt;
  if (data.periodId) {
    const [p] = await db
      .select({ startsAt: period.startsAt, endsAt: period.endsAt })
      .from(period)
      .where(
        and(
          eq(period.tenantId, context.tenantId),
          eq(period.id, data.periodId),
          eq(period.branchId, info.branchId),
          isNull(period.archivedAt),
        ),
      );
    if (!p) throw new TimetableNotFoundError();
    startsAt = p.startsAt.slice(0, 5);
    endsAt = p.endsAt.slice(0, 5);
  }
  if (data.classroomId) {
    const [r] = await db
      .select({ id: room.id })
      .from(room)
      .where(
        and(
          eq(room.tenantId, context.tenantId),
          eq(room.id, data.classroomId),
          eq(room.branchId, info.branchId),
          isNull(room.archivedAt),
        ),
      );
    if (!r) throw new TimetableNotFoundError();
  }
  if (data.subjectId) {
    const [s] = await db
      .select({ id: subj.id })
      .from(subj)
      .where(
        and(
          eq(subj.tenantId, context.tenantId),
          eq(subj.id, data.subjectId),
          eq(subj.branchProgramId, info.branchProgramId),
          isNull(subj.archivedAt),
        ),
      );
    if (!s) throw new TimetableNotFoundError();
  }
  if (data.staffId) {
    const today = await institutionToday(db, context.tenantId);
    if (
      !(await staffTeaches(
        db,
        context.tenantId,
        data.staffId,
        data.group,
        data.subjectId,
        today,
      ))
    )
      throw new TimetableTeacherUnassignedError();
  }
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(slot)
      .values({
        tenantId: context.tenantId,
        branchProgramId: info.branchProgramId,
        branchId: info.branchId,
        sectionId: "sectionId" in data.group ? data.group.sectionId : null,
        batchId: "batchId" in data.group ? data.group.batchId : null,
        subjectId: data.subjectId,
        staffId: data.staffId,
        classroomId: data.classroomId,
        periodId: data.periodId,
        weekday: data.weekday,
        startsAt: startsAt!,
        endsAt: endsAt!,
        createdByUserId: context.userId,
      })
      .returning({ id: slot.id });
    await audit(
      tx,
      context,
      "timetable_slot.added",
      "timetable_slot",
      row!.id,
      {
        group: info.key,
        weekday: data.weekday,
        startsAt,
        endsAt,
      },
    );
    return { id: row!.id };
  });
}

async function lockSlot(
  tx: DbExecutor,
  context: AccessContext,
  slotId: string,
) {
  assertCan(context, "timetable.manage");
  if (!idSchema.safeParse(slotId).success) throw new TimetableNotFoundError();
  const [row] = await tx
    .select({ id: slot.id, status: slot.status, branchId: slot.branchId })
    .from(slot)
    .where(and(eq(slot.tenantId, context.tenantId), eq(slot.id, slotId)))
    .for("update");
  if (!row || !canAccessBranch(context, row.branchId))
    throw new TimetableNotFoundError();
  return { ...row, status: row.status as TimetableSlotStatus };
}

/** Removes a draft slot. */
export async function deleteDraftSlot(
  db: Database,
  context: AccessContext,
  slotId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const row = await lockSlot(tx, context, slotId);
    if (row.status !== "draft")
      throw new TimetableStateError(
        "Only a draft slot can be removed. Retire a published one.",
      );
    await tx
      .delete(slot)
      .where(and(eq(slot.tenantId, context.tenantId), eq(slot.id, row.id)));
    await audit(
      tx,
      context,
      "timetable_slot.removed",
      "timetable_slot",
      row.id,
    );
  });
}

/** Takes a published slot off the timetable. */
export async function retireSlot(
  db: Database,
  context: AccessContext,
  slotId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const row = await lockSlot(tx, context, slotId);
    if (row.status !== "published")
      throw new TimetableStateError("Only a published slot can be retired.");
    await tx
      .update(slot)
      .set({
        status: "retired",
        retiredByUserId: context.userId,
        retiredAt: sql`now()`,
      })
      .where(and(eq(slot.tenantId, context.tenantId), eq(slot.id, row.id)));
    await audit(
      tx,
      context,
      "timetable_slot.retired",
      "timetable_slot",
      row.id,
    );
  });
}

export type SlotView = {
  id: string;
  status: TimetableSlotStatus;
  weekday: number;
  startsAt: string;
  endsAt: string;
  groupKey: string;
  groupLabel: string;
  branchId: string;
  subjectName: string | null;
  staffId: string | null;
  staffName: string | null;
  classroomId: string | null;
  classroomName: string | null;
};

function slotQuery(db: DbExecutor) {
  return db
    .select({
      id: slot.id,
      status: slot.status,
      weekday: slot.weekday,
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
      sectionId: slot.sectionId,
      batchId: slot.batchId,
      branchId: slot.branchId,
      groupLabel: sql<string>`coalesce(${cls.name} || ' ' || ${sec.name}, ${course.name} || ' – ' || ${bat.name})`,
      subjectName: subj.name,
      staffId: slot.staffId,
      staffName: st.fullName,
      classroomId: slot.classroomId,
      classroomName: room.name,
    })
    .from(slot)
    .leftJoin(
      sec,
      and(eq(sec.tenantId, slot.tenantId), eq(sec.id, slot.sectionId)),
    )
    .leftJoin(cls, and(eq(cls.tenantId, sec.tenantId), eq(cls.id, sec.classId)))
    .leftJoin(
      bat,
      and(eq(bat.tenantId, slot.tenantId), eq(bat.id, slot.batchId)),
    )
    .leftJoin(
      course,
      and(eq(course.tenantId, bat.tenantId), eq(course.id, bat.courseId)),
    )
    .leftJoin(
      subj,
      and(eq(subj.tenantId, slot.tenantId), eq(subj.id, slot.subjectId)),
    )
    .leftJoin(st, and(eq(st.tenantId, slot.tenantId), eq(st.id, slot.staffId)))
    .leftJoin(
      room,
      and(eq(room.tenantId, slot.tenantId), eq(room.id, slot.classroomId)),
    );
}

const toView = (
  r: Awaited<ReturnType<typeof slotQuery>>[number],
): SlotView => ({
  id: r.id,
  status: r.status as TimetableSlotStatus,
  weekday: r.weekday,
  startsAt: r.startsAt.slice(0, 5),
  endsAt: r.endsAt.slice(0, 5),
  groupKey: r.sectionId ? `section:${r.sectionId}` : `batch:${r.batchId}`,
  groupLabel: r.groupLabel,
  branchId: r.branchId,
  subjectName: r.subjectName,
  staffId: r.staffId,
  staffName: r.staffName,
  classroomId: r.classroomId,
  classroomName: r.classroomName,
});

/** May this person read the group's timetable? Planners in its branch, or its teachers. */
async function mayReadGroup(
  db: Database,
  context: AccessContext,
  group: TimetableGroup,
) {
  if (!can(context, "timetable.read")) return null;
  const info = await loadAttendanceGroup(db, context.tenantId, group);
  if (!info) return null;
  const plans =
    can(context, "timetable.manage") && canAccessBranch(context, info.branchId);
  if (!plans && !(await canTeachGroup(db, context, group))) return null;
  return { info, plans };
}

export type GroupTimetable = {
  groupKey: string;
  groupLabel: string;
  branchId: string;
  canPlan: boolean;
  slots: SlotView[];
  /** Clashes of this group's drafts, in words. Empty when publishing would succeed. */
  clashes: string[];
};

const WEEKDAYS = [
  "",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
const REASON: Record<ConflictReason, string> = {
  teacher: "same teacher",
  classroom: "same room",
  group: "same class or batch",
};

function describe(a: SlotView, b: SlotView, reasons: ConflictReason[]): string {
  const who = reasons
    .map((r) =>
      r === "teacher"
        ? `${REASON[r]} (${a.staffName ?? ""})`
        : r === "classroom"
          ? `${REASON[r]} (${a.classroomName ?? ""})`
          : REASON[r],
    )
    .join(", ");
  return `${WEEKDAYS[a.weekday]} ${a.startsAt}–${a.endsAt} ${a.groupLabel} clashes with ${b.startsAt}–${b.endsAt} ${b.groupLabel}${b.status === "draft" ? " (draft)" : ""}: ${who}.`;
}

const forCheck = (v: SlotView): SlotForCheck => ({
  id: v.id,
  weekday: v.weekday,
  startsAt: v.startsAt,
  endsAt: v.endsAt,
  staffId: v.staffId,
  classroomId: v.classroomId,
  groupKey: v.groupKey,
});

/** The group's drafts against every published slot of the institute that could clash with them. */
async function groupClashes(
  db: DbExecutor,
  tenantId: string,
  drafts: SlotView[],
): Promise<string[]> {
  if (drafts.length === 0) return [];
  const staffIds = [
    ...new Set(drafts.map((d) => d.staffId).filter((x): x is string => !!x)),
  ];
  const roomIds = [
    ...new Set(
      drafts.map((d) => d.classroomId).filter((x): x is string => !!x),
    ),
  ];
  const first = drafts[0]!;
  const published = (
    await slotQuery(db).where(
      and(
        eq(slot.tenantId, tenantId),
        eq(slot.status, "published"),
        inArray(slot.weekday, [...new Set(drafts.map((d) => d.weekday))]),
        or(
          staffIds.length ? inArray(slot.staffId, staffIds) : sql`false`,
          roomIds.length ? inArray(slot.classroomId, roomIds) : sql`false`,
          first.groupKey.startsWith("section:")
            ? eq(slot.sectionId, first.groupKey.slice(8))
            : eq(slot.batchId, first.groupKey.slice(6)),
        ),
      ),
    )
  ).map(toView);
  const byId = new Map([...drafts, ...published].map((s) => [s.id, s]));
  return findConflicts(drafts.map(forCheck), published.map(forCheck)).map((c) =>
    describe(byId.get(c.a)!, byId.get(c.b)!, c.reasons),
  );
}

/** A class's or batch's slots (drafts only for planners) with its current clashes, or null. */
export async function getGroupTimetable(
  db: Database,
  context: AccessContext,
  group: TimetableGroup,
): Promise<GroupTimetable | null> {
  const parsed = groupSchema.safeParse(group);
  if (!parsed.success) return null;
  const allowed = await mayReadGroup(db, context, parsed.data);
  if (!allowed) return null;
  const rows = (
    await slotQuery(db)
      .where(
        and(
          eq(slot.tenantId, context.tenantId),
          "sectionId" in parsed.data
            ? eq(slot.sectionId, parsed.data.sectionId)
            : eq(slot.batchId, parsed.data.batchId),
          allowed.plans
            ? inArray(slot.status, ["draft", "published"])
            : eq(slot.status, "published"),
        ),
      )
      .orderBy(asc(slot.weekday), asc(slot.startsAt))
  ).map(toView);
  return {
    groupKey: allowed.info.key,
    groupLabel: allowed.info.label,
    branchId: allowed.info.branchId,
    canPlan: allowed.plans,
    slots: rows,
    clashes: allowed.plans
      ? await groupClashes(
          db,
          context.tenantId,
          rows.filter((r) => r.status === "draft"),
        )
      : [],
  };
}

/**
 * Publishes every draft slot of a class or batch at once. Refused with the clashes named while any exists (the
 * database checks again under a per-institute lock).
 */
export async function publishGroupTimetable(
  db: Database,
  context: AccessContext,
  group: TimetableGroup,
): Promise<{ published: number }> {
  assertCan(context, "timetable.manage");
  const data = groupSchema.parse(group);
  const info = await loadAttendanceGroup(db, context.tenantId, data);
  if (!info || !canAccessBranch(context, info.branchId))
    throw new TimetableNotFoundError();
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${"timetable:" + context.tenantId}))`,
    );
    const drafts = (
      await slotQuery(tx).where(
        and(
          eq(slot.tenantId, context.tenantId),
          "sectionId" in data
            ? eq(slot.sectionId, data.sectionId)
            : eq(slot.batchId, data.batchId),
          eq(slot.status, "draft"),
        ),
      )
    ).map(toView);
    if (drafts.length === 0)
      throw new TimetableStateError("There are no draft slots to publish.");
    const clashes = await groupClashes(tx, context.tenantId, drafts);
    if (clashes.length > 0) throw new TimetableConflictError(clashes);
    await tx
      .update(slot)
      .set({
        status: "published",
        publishedByUserId: context.userId,
        publishedAt: sql`now()`,
      })
      .where(
        and(
          eq(slot.tenantId, context.tenantId),
          inArray(
            slot.id,
            drafts.map((d) => d.id),
          ),
        ),
      );
    await audit(
      tx,
      context,
      "timetable.published",
      "timetable_group",
      info.key.split(":")[1]!,
      {
        group: info.key,
        slots: drafts.length,
      },
    );
    return { published: drafts.length };
  });
}

/** Copies a batch's advertised schedule (Phase 13A `coaching_batch_slots`) into draft slots without a teacher. */
export async function copyBatchSchedule(
  db: Database,
  context: AccessContext,
  batchId: string,
): Promise<{ added: number }> {
  assertCan(context, "timetable.manage");
  if (!idSchema.safeParse(batchId).success) throw new TimetableNotFoundError();
  const info = await loadAttendanceGroup(db, context.tenantId, { batchId });
  if (!info || !canAccessBranch(context, info.branchId))
    throw new TimetableNotFoundError();
  const bs = schema.coachingBatchSlots;
  const rows = await db
    .select({ weekday: bs.weekday, startsAt: bs.startsAt, endsAt: bs.endsAt })
    .from(bs)
    .where(and(eq(bs.tenantId, context.tenantId), eq(bs.batchId, batchId)));
  let added = 0;
  for (const r of rows) {
    await addDraftSlot(db, context, {
      group: { batchId },
      weekday: r.weekday,
      startsAt: r.startsAt.slice(0, 5),
      endsAt: r.endsAt.slice(0, 5),
    });
    added += 1;
  }
  return { added };
}

/** The signed-in teacher's published week, from their staff record (`timetable.read`). */
export async function listMyWeek(
  db: Database,
  context: AccessContext,
): Promise<SlotView[]> {
  if (!can(context, "timetable.read")) return [];
  const rows = await slotQuery(db)
    .where(
      and(
        eq(slot.tenantId, context.tenantId),
        eq(slot.status, "published"),
        eq(st.membershipId, context.membershipId),
      ),
    )
    .orderBy(asc(slot.weekday), asc(slot.startsAt));
  return rows.map(toView);
}

export { WEEKDAYS };

// ---------------------------------------------------------------- editor choices (24A.2)

export type TimetableGroupChoice = {
  key: string;
  label: string;
  branchId: string;
};

/**
 * Classes and batches whose timetable the person may open: every open section and batch in a planner's branches, and
 * the groups a teacher teaches today.
 */
export async function listTimetableGroups(
  db: Database,
  context: AccessContext,
): Promise<TimetableGroupChoice[]> {
  if (!can(context, "timetable.read")) return [];
  const seen = new Map<string, TimetableGroupChoice>();
  const yr = schema.academicYears;
  const plans = can(context, "timetable.manage");
  const sections = await db
    .select({
      id: sec.id,
      branchId: sec.branchId,
      label: sql<string>`${cls.name} || ' ' || ${sec.name} || ' (' || ${yr.name} || ')'`,
    })
    .from(sec)
    .innerJoin(
      cls,
      and(eq(cls.tenantId, sec.tenantId), eq(cls.id, sec.classId)),
    )
    .innerJoin(
      yr,
      and(eq(yr.tenantId, sec.tenantId), eq(yr.id, sec.academicYearId)),
    )
    .where(
      and(
        eq(sec.tenantId, context.tenantId),
        isNull(sec.archivedAt),
        isNull(cls.archivedAt),
      ),
    )
    .orderBy(asc(cls.sortOrder), asc(cls.name), asc(sec.name))
    .limit(1000);
  const batches = await db
    .select({
      id: bat.id,
      branchId: course.branchId,
      label: sql<string>`${course.name} || ' – ' || ${bat.name}`,
    })
    .from(bat)
    .innerJoin(
      course,
      and(eq(course.tenantId, bat.tenantId), eq(course.id, bat.courseId)),
    )
    .where(
      and(
        eq(bat.tenantId, context.tenantId),
        isNull(bat.archivedAt),
        isNull(course.archivedAt),
      ),
    )
    .orderBy(asc(course.name), asc(bat.name))
    .limit(1000);
  const all = [
    ...sections.map((s) => ({
      key: `section:${s.id}`,
      label: s.label,
      branchId: s.branchId,
      group: { sectionId: s.id },
    })),
    ...batches.map((b) => ({
      key: `batch:${b.id}`,
      label: b.label,
      branchId: b.branchId,
      group: { batchId: b.id },
    })),
  ];
  // A teacher's own groups come from their current assignments (no per-group query).
  const taught = new Set<string>();
  const today = await institutionToday(db, context.tenantId);
  for (const a of await listMyTeacherAssignments(db, context, { on: today })) {
    if (a.startsOn > today) continue;
    taught.add(a.sectionId ? `section:${a.sectionId}` : `batch:${a.batchId}`);
  }
  for (const g of all) {
    if ((plans && canAccessBranch(context, g.branchId)) || taught.has(g.key))
      seen.set(g.key, { key: g.key, label: g.label, branchId: g.branchId });
  }
  return [...seen.values()];
}

/** The branches a planner works in, for the rooms and periods forms. */
export async function listPlannerBranches(
  db: Database,
  context: AccessContext,
): Promise<Choice[]> {
  if (!can(context, "timetable.manage")) return [];
  const b = schema.branches;
  const rows = await db
    .select({ value: b.id, label: b.name })
    .from(b)
    .where(and(eq(b.tenantId, context.tenantId), isNull(b.archivedAt)))
    .orderBy(asc(b.name));
  return rows.filter((r) => canAccessBranch(context, r.value));
}

/** Teachers currently assigned to the group (any subject) and the group's subjects, for the add-slot form. */
export async function listSlotChoices(
  db: Database,
  context: AccessContext,
  group: TimetableGroup,
): Promise<{ teachers: Choice[]; subjects: Choice[] }> {
  if (!can(context, "timetable.manage")) return { teachers: [], subjects: [] };
  const info = await loadAttendanceGroup(db, context.tenantId, group);
  if (!info || !canAccessBranch(context, info.branchId))
    return { teachers: [], subjects: [] };
  const today = await institutionToday(db, context.tenantId);
  const teachers = await db
    .selectDistinct({ value: st.id, label: st.fullName })
    .from(ta)
    .innerJoin(st, and(eq(st.tenantId, ta.tenantId), eq(st.id, ta.staffId)))
    .where(
      and(
        eq(ta.tenantId, context.tenantId),
        "sectionId" in group
          ? eq(ta.sectionId, group.sectionId)
          : eq(ta.batchId, group.batchId),
        lte(ta.startsOn, today),
        or(isNull(ta.endsOn), gte(ta.endsOn, today)),
        isNull(st.archivedAt),
      ),
    )
    .orderBy(asc(st.fullName));
  const subjects = await db
    .select({ value: subj.id, label: subj.name })
    .from(subj)
    .where(
      and(
        eq(subj.tenantId, context.tenantId),
        eq(subj.branchProgramId, info.branchProgramId),
        isNull(subj.archivedAt),
      ),
    )
    .orderBy(asc(subj.name));
  return { teachers, subjects };
}
