import {
  and,
  asc,
  desc,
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
import type { PtmBookingStatus, PtmDayStatus } from "@/lib/db/schema/meetings";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import {
  auditBase,
  branchVisibility,
  isUniqueViolation,
} from "@/modules/academics-school/shared";
import {
  AccessDeniedError,
  assertCan,
  can,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { myStaffRecord } from "@/modules/staff/leave";
import { institutionToday } from "@/modules/staff/assignments";
import { groupsOfEnrollments } from "@/modules/student-portal/me";
import {
  MeetingError,
  bk,
  cancelBookingRow,
  day,
  enrollmentsInBranch,
  insertBooking,
  loadDay,
  loadSitting,
  sit,
  type DayRow,
} from "./shared";
import { minutesOf, shortTime, slotTimes } from "./slots";

/**
 * Parent–teacher meeting days for staff (Phase 51, ADR-0059).
 *
 * - `ptm.manage` in the day's branch: set up the day (date, slot length, note for families), choose the teachers and
 *   their hours, open, close or cancel it, book for a family that called, cancel a booking, record outcomes.
 * - `ptm.attend`: a teacher sees only the days they sit on and only their own meetings, and records how each went.
 * - Families book in the portal (`./family.ts`). The outcome note is for staff only and never read for a family.
 */
const st = schema.staff;
const idSchema = z.uuid();

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date as YYYY-MM-DD.")
  .refine(
    (v) =>
      !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime()) &&
      new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v,
    "Enter a real date.",
  );
const clock = z
  .string()
  .trim()
  .refine((v) => minutesOf(v) !== null, "Enter a time as HH:MM.");
const optionalText = (max: number) =>
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().trim().max(max, `Use at most ${max} characters.`).optional(),
  );

const daySchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, "Give the day a short title.")
    .max(120, "Use at most 120 characters."),
  heldOn: isoDate,
  slotMinutes: z.coerce
    .number("Choose a slot length.")
    .int("Choose a slot length.")
    .min(5, "Slots are 5 to 60 minutes.")
    .max(60, "Slots are 5 to 60 minutes."),
  note: optionalText(500),
});
export type PtmDayInput = z.input<typeof daySchema>;

function assertManage(context: AccessContext, branchId: string) {
  assertCan(context, "ptm.manage", { type: "branch", branchId });
}

/** A day I may manage, locked, or not found. */
async function manageableDay(
  tx: DbExecutor,
  context: AccessContext,
  dayId: string,
): Promise<DayRow> {
  assertCan(context, "ptm.manage");
  if (!idSchema.safeParse(dayId).success) throw new MeetingError("not_found");
  const row = await loadDay(tx, context.tenantId, dayId, true);
  if (
    !row ||
    !can(context, "ptm.manage", { type: "branch", branchId: row.branchId })
  )
    throw new MeetingError("not_found");
  return row;
}

/** Creates a draft meeting day in one of my branches. */
export async function createPtmDay(
  db: Database,
  context: AccessContext,
  input: PtmDayInput & { branchId: string },
): Promise<{ id: string }> {
  assertCan(context, "ptm.manage");
  const data = daySchema.parse(input);
  if (!idSchema.safeParse(input.branchId).success)
    throw new MeetingError("not_found");
  assertManage(context, input.branchId);
  const [branch] = await db
    .select({ id: schema.branches.id })
    .from(schema.branches)
    .where(
      and(
        eq(schema.branches.tenantId, context.tenantId),
        eq(schema.branches.id, input.branchId),
        isNull(schema.branches.archivedAt),
      ),
    );
  if (!branch) throw new MeetingError("not_found");
  if (data.heldOn < (await institutionToday(db, context.tenantId)))
    throw new MeetingError("past");
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(day)
      .values({
        tenantId: context.tenantId,
        branchId: branch.id,
        title: data.title,
        heldOn: data.heldOn,
        slotMinutes: data.slotMinutes,
        note: data.note ?? null,
        createdByUserId: context.userId,
      })
      .returning({ id: day.id });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "ptm_day.created",
      resourceType: "ptm_day",
      resourceId: row!.id,
      newValues: { heldOn: data.heldOn, slotMinutes: data.slotMinutes },
    });
    return row!;
  });
}

/** Branches where I may set up meeting days (`ptm.manage`), not archived. */
export async function meetingBranches(
  db: Database,
  context: AccessContext,
): Promise<{ id: string; name: string }[]> {
  assertCan(context, "ptm.manage");
  const br = schema.branches;
  return db
    .select({ id: br.id, name: br.name })
    .from(br)
    .where(
      and(
        eq(br.tenantId, context.tenantId),
        isNull(br.archivedAt),
        branchVisibility(context, br.id),
      ),
    )
    .orderBy(asc(br.name));
}

/** Changes the title and note; the date and slot length only while the day is a draft. */
export async function updatePtmDay(
  db: Database,
  context: AccessContext,
  input: PtmDayInput & { dayId: string },
): Promise<void> {
  const data = daySchema.parse(input);
  const today = await institutionToday(db, context.tenantId);
  await db.transaction(async (tx) => {
    const row = await manageableDay(tx, context, input.dayId);
    if (row.status === "cancelled") throw new MeetingError("cancelled");
    const scheduleChanged =
      data.heldOn !== row.heldOn || data.slotMinutes !== row.slotMinutes;
    if (scheduleChanged && row.status !== "draft")
      throw new MeetingError("not_draft");
    if (scheduleChanged && data.heldOn < today) throw new MeetingError("past");
    if (data.slotMinutes !== row.slotMinutes) {
      const sittings = await tx
        .select({ startsAt: sit.startsAt, endsAt: sit.endsAt })
        .from(sit)
        .where(and(eq(sit.tenantId, context.tenantId), eq(sit.dayId, row.id)));
      if (
        sittings.some(
          (s) => slotTimes(s.startsAt, s.endsAt, data.slotMinutes).length === 0,
        )
      )
        throw new MeetingError("hours");
    }
    await tx
      .update(day)
      .set({
        title: data.title,
        note: data.note ?? null,
        heldOn: data.heldOn,
        slotMinutes: data.slotMinutes,
      })
      .where(eq(day.id, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "ptm_day.updated",
      resourceType: "ptm_day",
      resourceId: row.id,
      previousValues: { heldOn: row.heldOn, slotMinutes: row.slotMinutes },
      newValues: { heldOn: data.heldOn, slotMinutes: data.slotMinutes },
    });
  });
}

const NEXT: Record<PtmDayStatus, PtmDayStatus[]> = {
  draft: ["open", "cancelled"],
  open: ["closed", "cancelled"],
  closed: ["open", "cancelled"],
  cancelled: [],
};

/**
 * Opens the day to families (it needs a teacher and must not be past), closes portal booking, or cancels the day for
 * good. Bookings are kept as they are; families see the day as cancelled. Audited with counts only.
 */
export async function setPtmDayStatus(
  db: Database,
  context: AccessContext,
  input: { dayId: string; status: string },
): Promise<void> {
  const status = z
    .enum(["open", "closed", "cancelled"], "Choose open, closed or cancelled.")
    .parse(input.status);
  const today = await institutionToday(db, context.tenantId);
  await db.transaction(async (tx) => {
    const row = await manageableDay(tx, context, input.dayId);
    if (row.status === "cancelled") throw new MeetingError("cancelled");
    if (!NEXT[row.status].includes(status)) throw new MeetingError("status");
    if (status === "open") {
      if (row.heldOn < today) throw new MeetingError("past");
      const [count] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(sit)
        .where(and(eq(sit.tenantId, context.tenantId), eq(sit.dayId, row.id)));
      if (!count?.n) throw new MeetingError("no_sittings");
    }
    await tx
      .update(day)
      .set({
        status,
        openedAt:
          status === "open" ? (row.openedAt ?? new Date()) : row.openedAt,
      })
      .where(eq(day.id, row.id));
    const [active] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(bk)
      .innerJoin(
        sit,
        and(eq(sit.tenantId, bk.tenantId), eq(sit.id, bk.sittingId)),
      )
      .where(
        and(
          eq(bk.tenantId, context.tenantId),
          eq(sit.dayId, row.id),
          eq(bk.status, "booked"),
        ),
      );
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: `ptm_day.${status}`,
      resourceType: "ptm_day",
      resourceId: row.id,
      previousValues: { status: row.status },
      newValues: { status, bookedMeetings: active?.n ?? 0 },
    });
  });
}

export type PtmDaySummary = {
  id: string;
  branchId: string;
  branchName: string;
  title: string;
  heldOn: string;
  slotMinutes: number;
  status: PtmDayStatus;
  teachers: number;
  booked: number;
  /** I sit on this day (my own meetings). */
  sitting: boolean;
};

/**
 * Meeting days I can see, newest first: every day in my branches with `ptm.manage`, and the days I sit on with
 * `ptm.attend`.
 */
export async function listPtmDays(
  db: Database,
  context: AccessContext,
): Promise<PtmDaySummary[]> {
  const manage = can(context, "ptm.manage");
  if (!manage) assertCan(context, "ptm.attend");
  const me = await myStaffRecord(db, context);
  const mine = me
    ? sql`exists (select 1 from ${sit} s where s.tenant_id = ${day.tenantId} and s.day_id = ${day.id} and s.staff_id = ${me.id})`
    : sql`false`;
  const rows = await db
    .select({
      id: day.id,
      branchId: day.branchId,
      branchName: schema.branches.name,
      title: day.title,
      heldOn: day.heldOn,
      slotMinutes: day.slotMinutes,
      status: day.status,
      teachers: sql<number>`(select count(*)::int from ${sit} s where s.tenant_id = ${day.tenantId} and s.day_id = ${day.id})`,
      booked: sql<number>`(select count(*)::int from ${bk} b join ${sit} s on s.tenant_id = b.tenant_id and s.id = b.sitting_id
        where b.tenant_id = ${day.tenantId} and s.day_id = ${day.id} and b.status <> 'cancelled')`,
      sitting: sql<boolean>`${mine}`,
    })
    .from(day)
    .innerJoin(
      schema.branches,
      and(
        eq(schema.branches.tenantId, day.tenantId),
        eq(schema.branches.id, day.branchId),
      ),
    )
    .where(
      and(
        eq(day.tenantId, context.tenantId),
        manage
          ? or(
              branchVisibility(context, day.branchId) ?? sql`true`,
              and(mine, ne(day.status, "draft")),
            )
          : and(mine, ne(day.status, "draft")),
      ),
    )
    .orderBy(desc(day.heldOn), asc(day.title))
    .limit(200);
  return rows;
}

export type SlotView = {
  time: string;
  booking: {
    id: string;
    studentId: string;
    studentName: string;
    bookedBy: string | null;
    fromPortal: boolean;
    status: PtmBookingStatus;
    outcomeNote: string | null;
  } | null;
};

export type SittingView = {
  id: string;
  staffId: string;
  teacherName: string;
  startsAt: string;
  endsAt: string;
  room: string | null;
  openToAll: boolean;
  slots: SlotView[];
  /** Bookings whose time is no longer on the grid cannot exist (trigger); cancelled ones, for the record. */
  cancelled: { id: string; time: string; studentName: string }[];
  mine: boolean;
};

export type PtmDayDetail = PtmDaySummary & {
  note: string | null;
  manage: boolean;
  today: string;
  sittings: SittingView[];
};

/**
 * One day with its sittings and every slot. With `ptm.manage` in its branch: all of it. A teacher (`ptm.attend`) sees
 * the day only if they sit on it, and only their own sitting; never a draft.
 */
export async function getPtmDay(
  db: Database,
  context: AccessContext,
  dayId: string,
): Promise<PtmDayDetail | null> {
  const manageAny = can(context, "ptm.manage");
  if (!manageAny) assertCan(context, "ptm.attend");
  if (!idSchema.safeParse(dayId).success) return null;
  const row = await loadDay(db, context.tenantId, dayId);
  if (!row) return null;
  const manage = can(context, "ptm.manage", {
    type: "branch",
    branchId: row.branchId,
  });
  const me = await myStaffRecord(db, context);
  const sittings = await db
    .select({
      id: sit.id,
      staffId: sit.staffId,
      teacherName: st.fullName,
      startsAt: sit.startsAt,
      endsAt: sit.endsAt,
      room: sit.room,
      openToAll: sit.openToAll,
    })
    .from(sit)
    .innerJoin(st, and(eq(st.tenantId, sit.tenantId), eq(st.id, sit.staffId)))
    .where(
      and(
        eq(sit.tenantId, context.tenantId),
        eq(sit.dayId, row.id),
        manage ? undefined : me ? eq(sit.staffId, me.id) : sql`false`,
      ),
    )
    .orderBy(asc(st.fullName));
  if (!manage && (sittings.length === 0 || row.status === "draft")) return null;
  const bookings = sittings.length
    ? await db
        .select({
          id: bk.id,
          sittingId: bk.sittingId,
          startsAt: bk.startsAt,
          studentId: bk.studentId,
          studentName: schema.students.fullName,
          bookedBy: schema.guardians.fullName,
          fromPortal: bk.fromPortal,
          status: bk.status,
          outcomeNote: bk.outcomeNote,
        })
        .from(bk)
        .innerJoin(
          schema.students,
          and(
            eq(schema.students.tenantId, bk.tenantId),
            eq(schema.students.id, bk.studentId),
          ),
        )
        .leftJoin(
          schema.guardians,
          and(
            eq(schema.guardians.tenantId, bk.tenantId),
            eq(schema.guardians.id, bk.guardianId),
          ),
        )
        .where(
          and(
            eq(bk.tenantId, context.tenantId),
            inArray(
              bk.sittingId,
              sittings.map((s) => s.id),
            ),
          ),
        )
        .orderBy(asc(bk.startsAt), asc(bk.createdAt))
    : [];
  const [branch] = await db
    .select({ name: schema.branches.name })
    .from(schema.branches)
    .where(
      and(
        eq(schema.branches.tenantId, context.tenantId),
        eq(schema.branches.id, row.branchId),
      ),
    );
  const views: SittingView[] = sittings.map((s) => {
    const mineB = bookings.filter((b) => b.sittingId === s.id);
    const live = new Map(
      mineB
        .filter((b) => b.status !== "cancelled")
        .map((b) => [shortTime(b.startsAt), b]),
    );
    return {
      ...s,
      startsAt: shortTime(s.startsAt),
      endsAt: shortTime(s.endsAt),
      slots: slotTimes(s.startsAt, s.endsAt, row.slotMinutes).map((time) => {
        const b = live.get(time);
        return {
          time,
          booking: b
            ? {
                id: b.id,
                studentId: b.studentId,
                studentName: b.studentName,
                bookedBy: b.bookedBy,
                fromPortal: b.fromPortal,
                status: b.status,
                outcomeNote: b.outcomeNote,
              }
            : null,
        };
      }),
      cancelled: mineB
        .filter((b) => b.status === "cancelled")
        .map((b) => ({
          id: b.id,
          time: shortTime(b.startsAt),
          studentName: b.studentName,
        })),
      mine: me?.id === s.staffId,
    };
  });
  return {
    id: row.id,
    branchId: row.branchId,
    branchName: branch?.name ?? "",
    title: row.title,
    heldOn: row.heldOn,
    slotMinutes: row.slotMinutes,
    status: row.status,
    note: row.note,
    teachers: views.length,
    booked: views.reduce(
      (n, s) => n + s.slots.filter((x) => x.booking).length,
      0,
    ),
    sitting: views.some((s) => s.mine),
    manage,
    today: await institutionToday(db, context.tenantId),
    sittings: views,
  };
}

/** Staff who work in the day's branch on its date and are not sitting yet (`ptm.manage`). */
export async function sittingChoices(
  db: Database,
  context: AccessContext,
  dayId: string,
): Promise<{ id: string; name: string }[]> {
  assertCan(context, "ptm.manage");
  if (!idSchema.safeParse(dayId).success) return [];
  const row = await loadDay(db, context.tenantId, dayId);
  if (!row) return [];
  assertManage(context, row.branchId);
  return staffInBranch(db, context.tenantId, row);
}

async function staffInBranch(
  db: DbExecutor,
  tenantId: string,
  row: DayRow,
  staffId?: string,
): Promise<{ id: string; name: string }[]> {
  const sas = schema.staffAssignments;
  return db
    .selectDistinct({ id: st.id, name: st.fullName })
    .from(st)
    .innerJoin(sas, and(eq(sas.tenantId, st.tenantId), eq(sas.staffId, st.id)))
    .where(
      and(
        eq(st.tenantId, tenantId),
        staffId ? eq(st.id, staffId) : undefined,
        isNull(st.archivedAt),
        ne(st.employmentStatus, "left"),
        eq(sas.branchId, row.branchId),
        lte(sas.startsOn, row.heldOn),
        or(isNull(sas.endsOn), gte(sas.endsOn, row.heldOn)),
        sql`not exists (select 1 from ${sit} s where s.tenant_id = ${st.tenantId} and s.day_id = ${row.id} and s.staff_id = ${st.id})`,
      ),
    )
    .orderBy(asc(st.fullName));
}

const sittingSchema = z.object({
  startsAt: clock,
  endsAt: clock,
  room: optionalText(60),
  openToAll: z.preprocess(
    (v) => v === true || v === "on" || v === "true",
    z.boolean(),
  ),
});
export type SittingInput = z.input<typeof sittingSchema>;

function checkHours(
  data: { startsAt: string; endsAt: string },
  slotMinutes: number,
) {
  if (slotTimes(data.startsAt, data.endsAt, slotMinutes).length === 0)
    throw new MeetingError("hours");
}

/** Adds a teacher to the day with their hours (`ptm.manage`). Not on a cancelled or past day. */
export async function addSitting(
  db: Database,
  context: AccessContext,
  input: SittingInput & { dayId: string; staffId: string },
): Promise<{ id: string }> {
  const data = sittingSchema.parse(input);
  if (!idSchema.safeParse(input.staffId).success)
    throw new MeetingError("teacher");
  const today = await institutionToday(db, context.tenantId);
  try {
    return await db.transaction(async (tx) => {
      const row = await manageableDay(tx, context, input.dayId);
      if (row.status === "cancelled") throw new MeetingError("cancelled");
      if (row.heldOn < today) throw new MeetingError("past");
      checkHours(data, row.slotMinutes);
      const [already] = await tx
        .select({ id: sit.id })
        .from(sit)
        .where(
          and(
            eq(sit.tenantId, context.tenantId),
            eq(sit.dayId, row.id),
            eq(sit.staffId, input.staffId),
          ),
        );
      if (already) throw new MeetingError("sitting_taken");
      const ok = await staffInBranch(tx, context.tenantId, row, input.staffId);
      if (ok.length === 0) throw new MeetingError("teacher");
      const [created] = await tx
        .insert(sit)
        .values({
          tenantId: context.tenantId,
          dayId: row.id,
          staffId: input.staffId,
          startsAt: data.startsAt,
          endsAt: data.endsAt,
          room: data.room ?? null,
          openToAll: data.openToAll,
          createdByUserId: context.userId,
        })
        .returning({ id: sit.id });
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "ptm_sitting.added",
        resourceType: "ptm_sitting",
        resourceId: created!.id,
        newValues: {
          dayId: row.id,
          staffId: input.staffId,
          startsAt: data.startsAt,
          endsAt: data.endsAt,
          openToAll: data.openToAll,
        },
      });
      return created!;
    });
  } catch (error) {
    if (isUniqueViolation(error, "ptm_sittings_day_staff_key"))
      throw new MeetingError("sitting_taken");
    throw error;
  }
}

async function manageableSitting(
  tx: DbExecutor,
  context: AccessContext,
  sittingId: string,
) {
  assertCan(context, "ptm.manage");
  if (!idSchema.safeParse(sittingId).success)
    throw new MeetingError("not_found");
  const s = await loadSitting(tx, context.tenantId, sittingId);
  if (!s) throw new MeetingError("not_found");
  const row = await manageableDay(tx, context, s.dayId);
  return { s, row };
}

/** Changes a teacher's hours, room or "open to all" (`ptm.manage`). Every booked meeting must still fit. */
export async function updateSitting(
  db: Database,
  context: AccessContext,
  input: SittingInput & { sittingId: string },
): Promise<void> {
  const data = sittingSchema.parse(input);
  await db.transaction(async (tx) => {
    const { s, row } = await manageableSitting(tx, context, input.sittingId);
    if (row.status === "cancelled") throw new MeetingError("cancelled");
    checkHours(data, row.slotMinutes);
    const grid = new Set(
      slotTimes(data.startsAt, data.endsAt, row.slotMinutes),
    );
    const live = await tx
      .select({ startsAt: bk.startsAt })
      .from(bk)
      .where(
        and(
          eq(bk.tenantId, context.tenantId),
          eq(bk.sittingId, s.id),
          ne(bk.status, "cancelled"),
        ),
      );
    if (live.some((b) => !grid.has(shortTime(b.startsAt))))
      throw new MeetingError("hours");
    await tx
      .update(sit)
      .set({
        startsAt: data.startsAt,
        endsAt: data.endsAt,
        room: data.room ?? null,
        openToAll: data.openToAll,
      })
      .where(eq(sit.id, s.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "ptm_sitting.changed",
      resourceType: "ptm_sitting",
      resourceId: s.id,
      previousValues: {
        startsAt: shortTime(s.startsAt),
        endsAt: shortTime(s.endsAt),
        openToAll: s.openToAll,
      },
      newValues: {
        startsAt: data.startsAt,
        endsAt: data.endsAt,
        openToAll: data.openToAll,
      },
    });
  });
}

/** Takes a teacher off the day (`ptm.manage`), only if nobody ever booked them. */
export async function removeSitting(
  db: Database,
  context: AccessContext,
  sittingId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const { s, row } = await manageableSitting(tx, context, sittingId);
    if (row.status === "cancelled") throw new MeetingError("cancelled");
    const [any] = await tx
      .select({ id: bk.id })
      .from(bk)
      .where(and(eq(bk.tenantId, context.tenantId), eq(bk.sittingId, s.id)))
      .limit(1);
    if (any) throw new MeetingError("has_bookings");
    await tx.delete(sit).where(eq(sit.id, s.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "ptm_sitting.removed",
      resourceType: "ptm_sitting",
      resourceId: s.id,
      previousValues: { dayId: row.id, staffId: s.staffId },
    });
  });
}

/** Students actively enrolled in the day's branch, for booking on a family's behalf (`ptm.manage`). */
export async function bookableStudents(
  db: Database,
  context: AccessContext,
  dayId: string,
): Promise<{ id: string; name: string }[]> {
  assertCan(context, "ptm.manage");
  if (!idSchema.safeParse(dayId).success) return [];
  const row = await loadDay(db, context.tenantId, dayId);
  if (!row) return [];
  assertManage(context, row.branchId);
  const en = schema.studentEnrollments;
  return db
    .selectDistinct({ id: schema.students.id, name: schema.students.fullName })
    .from(en)
    .innerJoin(
      schema.students,
      and(
        eq(schema.students.tenantId, en.tenantId),
        eq(schema.students.id, en.studentId),
      ),
    )
    .where(
      and(
        eq(en.tenantId, context.tenantId),
        eq(en.branchId, row.branchId),
        eq(en.status, "active"),
      ),
    )
    .orderBy(asc(schema.students.fullName))
    .limit(2000);
}

/**
 * Books a meeting for a family that called or came in (`ptm.manage`): any child actively enrolled in the branch, the
 * same rules as the portal (one of the child's teachers unless the sitting is open to all), while the day is open or
 * closed and not past.
 */
export async function bookForFamily(
  db: Database,
  context: AccessContext,
  input: { sittingId: string; startsAt: string; studentId: string },
): Promise<{ id: string }> {
  if (!idSchema.safeParse(input.studentId).success)
    throw new MeetingError("child");
  const today = await institutionToday(db, context.tenantId);
  try {
    return await db.transaction(async (tx) => {
      const { s, row } = await manageableSitting(tx, context, input.sittingId);
      if (row.heldOn < today) throw new MeetingError("too_late");
      const enrollments = await enrollmentsInBranch(
        tx,
        context.tenantId,
        input.studentId,
        row.branchId,
        false,
      );
      if (enrollments.length === 0) throw new MeetingError("child");
      return insertBooking(tx, context, {
        dayRow: row,
        sitting: s,
        startsAt: input.startsAt,
        studentId: input.studentId,
        groups: await groupsOfEnrollments(
          tx as Database,
          context.tenantId,
          enrollments,
        ),
        guardianId: null,
      });
    });
  } catch (error) {
    if (
      isUniqueViolation(error, "ptm_bookings_one_per_slot_key") ||
      isUniqueViolation(error, "ptm_bookings_one_per_child_key")
    )
      throw new MeetingError("slot_taken");
    throw error;
  }
}

/** The booking, its sitting and day, locked; or not found. */
async function lockedBooking(
  tx: DbExecutor,
  context: AccessContext,
  bookingId: string,
) {
  if (!idSchema.safeParse(bookingId).success)
    throw new MeetingError("not_found");
  const [b] = await tx
    .select()
    .from(bk)
    .where(and(eq(bk.tenantId, context.tenantId), eq(bk.id, bookingId)))
    .for("update");
  if (!b) throw new MeetingError("not_found");
  const s = await loadSitting(tx, context.tenantId, b.sittingId);
  const row = s ? await loadDay(tx, context.tenantId, s.dayId) : null;
  if (!s || !row) throw new MeetingError("not_found");
  return { b, s, row };
}

/** Cancels a booked meeting for the family (`ptm.manage` in the branch). */
export async function cancelBookingForFamily(
  db: Database,
  context: AccessContext,
  bookingId: string,
): Promise<void> {
  assertCan(context, "ptm.manage");
  await db.transaction(async (tx) => {
    const { row } = await lockedBooking(tx, context, bookingId);
    if (!can(context, "ptm.manage", { type: "branch", branchId: row.branchId }))
      throw new MeetingError("not_found");
    await cancelBookingRow(tx, context, bookingId, false);
  });
}

const outcomeSchema = z.object({
  outcome: z.enum(["attended", "no_show"], "Choose met or did not come."),
  note: optionalText(1000),
});

/**
 * Records how a meeting went, from the meeting day on: the teacher of the sitting (`ptm.attend`), or `ptm.manage` in
 * the branch. Recording again corrects it. The note is for staff only. Audited (without the note).
 */
export async function recordMeetingOutcome(
  db: Database,
  context: AccessContext,
  input: { bookingId: string; outcome: string; note?: string },
): Promise<void> {
  const data = outcomeSchema.parse(input);
  const today = await institutionToday(db, context.tenantId);
  const me = await myStaffRecord(db, context);
  await db.transaction(async (tx) => {
    const { b, s, row } = await lockedBooking(tx, context, input.bookingId);
    const manage = can(context, "ptm.manage", {
      type: "branch",
      branchId: row.branchId,
    });
    const teacher = can(context, "ptm.attend") && me?.id === s.staffId;
    if (!manage && !teacher) {
      if (can(context, "ptm.attend") || can(context, "ptm.manage"))
        throw new MeetingError("not_found");
      throw new AccessDeniedError();
    }
    if (b.status === "cancelled") throw new MeetingError("not_found");
    if (row.status === "cancelled") throw new MeetingError("cancelled");
    if (row.heldOn > today) throw new MeetingError("not_yet");
    await tx
      .update(bk)
      .set({
        status: data.outcome,
        outcomeNote: data.note ?? null,
        outcomeAt: new Date(),
        outcomeByUserId: context.userId,
      })
      .where(eq(bk.id, b.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "ptm_booking.outcome",
      resourceType: "ptm_booking",
      resourceId: b.id,
      previousValues: { status: b.status },
      newValues: { status: data.outcome, noted: Boolean(data.note) },
    });
  });
}
