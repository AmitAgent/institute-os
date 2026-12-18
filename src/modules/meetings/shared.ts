import { and, eq, gte, inArray, isNull, lte, ne, or } from "drizzle-orm";
import { schema } from "@/lib/db";
import type { PtmDayStatus } from "@/lib/db/schema/meetings";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import { auditBase } from "@/modules/academics-school/shared";
import type { AccessContext } from "@/modules/identity-access/policy";
import { onGrid, shortTime } from "./slots";

/**
 * What staff and family meeting services share (Phase 51, ADR-0059): errors, loading a day, the child's teachers, and
 * the one place a booking is written. Every booking locks its day first, so the checks below (slot free, the child not
 * already with this teacher or elsewhere at that time) never race.
 */
export const day = schema.ptmDays;
export const sit = schema.ptmSittings;
export const bk = schema.ptmBookings;

export type MeetingErrorReason =
  | "not_found"
  | "past"
  | "not_draft"
  | "cancelled"
  | "status"
  | "no_sittings"
  | "teacher"
  | "sitting_taken"
  | "hours"
  | "has_bookings"
  | "slot"
  | "slot_taken"
  | "child"
  | "child_booked"
  | "same_time"
  | "not_teaching"
  | "closed"
  | "too_late"
  | "not_yet"
  | "no_guardian";

export class MeetingError extends Error {
  constructor(readonly reason: MeetingErrorReason) {
    super(
      {
        not_found: "That meeting was not found.",
        past: "Choose today or a later date.",
        not_draft:
          "The date and slot length cannot change once families can see the day.",
        cancelled: "This meeting day was cancelled.",
        status: "This meeting day cannot be moved to that state.",
        no_sittings: "Add at least one teacher before opening the day.",
        teacher: "Choose a teacher who works in this branch on that day.",
        sitting_taken: "That teacher is already sitting on this day.",
        hours:
          "Check the hours: the end must be after the start, leave room for at least one slot, and keep every booked meeting.",
        has_bookings:
          "Families have booked this teacher. Cancel those bookings first, or change the hours instead.",
        slot: "That time is not one of the teacher's slots.",
        slot_taken: "That time was just taken. Choose another.",
        child: "Choose a child enrolled in this branch.",
        child_booked: "This child already has a meeting with this teacher.",
        same_time: "This child already has another meeting at that time.",
        not_teaching:
          "This teacher does not teach this child. Choose one of the child's teachers.",
        closed: "Bookings for this day are closed.",
        too_late:
          "Bookings close the day before the meeting. Please call the office.",
        not_yet: "Outcomes can be recorded from the meeting day.",
        no_guardian: "This sign-in is not a parent of this institute.",
      }[reason],
    );
    this.name = "MeetingError";
  }
}

export type DayRow = typeof day.$inferSelect;

/** One day of this institute, optionally locked, or null. No permission check. */
export async function loadDay(
  db: DbExecutor,
  tenantId: string,
  dayId: string,
  lock = false,
): Promise<DayRow | null> {
  const query = db
    .select()
    .from(day)
    .where(and(eq(day.tenantId, tenantId), eq(day.id, dayId)));
  const [row] = lock ? await query.for("update") : await query;
  return row ?? null;
}

export type SittingRow = typeof sit.$inferSelect;

/** A sitting and its day, or null. No permission check. */
export async function loadSitting(
  db: DbExecutor,
  tenantId: string,
  sittingId: string,
): Promise<SittingRow | null> {
  const [row] = await db
    .select()
    .from(sit)
    .where(and(eq(sit.tenantId, tenantId), eq(sit.id, sittingId)));
  return row ?? null;
}

/** A day is shown to families once it was opened (a day cancelled while still a draft never was). */
export const familyCanSee = (d: Pick<DayRow, "status" | "openedAt">) =>
  d.status !== "draft" && d.openedAt !== null;

/** Families may book or cancel only while the day is open and before the day itself. */
export const familyMayBook = (
  d: Pick<DayRow, "status" | "heldOn">,
  today: string,
) => d.status === "open" && today < d.heldOn;

export type StudentGroups = { sectionIds: string[]; batchIds: string[] };

/**
 * Staff who teach one of these groups on `heldOn`: a class teacher or subject teacher assignment that covers the date
 * and was not ended. Substitutes do not count: the family meets the child's own teachers.
 */
export async function teachersOfGroups(
  db: DbExecutor,
  tenantId: string,
  groups: StudentGroups,
  heldOn: string,
): Promise<Set<string>> {
  if (groups.sectionIds.length === 0 && groups.batchIds.length === 0)
    return new Set();
  const ta = schema.teacherAssignments;
  const rows = await db
    .selectDistinct({ staffId: ta.staffId })
    .from(ta)
    .where(
      and(
        eq(ta.tenantId, tenantId),
        inArray(ta.kind, ["class_teacher", "subject_teacher"]),
        isNull(ta.endedAt),
        lte(ta.startsOn, heldOn),
        or(isNull(ta.endsOn), gte(ta.endsOn, heldOn)),
        or(
          groups.sectionIds.length
            ? inArray(ta.sectionId, groups.sectionIds)
            : undefined,
          groups.batchIds.length
            ? inArray(ta.batchId, groups.batchIds)
            : undefined,
        ),
      ),
    );
  return new Set(rows.map((r) => r.staffId));
}

/** The child's active enrollments in a branch (optionally only those visible to guardians). */
export async function enrollmentsInBranch(
  db: DbExecutor,
  tenantId: string,
  studentId: string,
  branchId: string,
  visibleToGuardiansOnly: boolean,
): Promise<string[]> {
  const en = schema.studentEnrollments;
  const rows = await db
    .select({ id: en.id })
    .from(en)
    .where(
      and(
        eq(en.tenantId, tenantId),
        eq(en.studentId, studentId),
        eq(en.branchId, branchId),
        eq(en.status, "active"),
        visibleToGuardiansOnly ? eq(en.visibleToGuardians, true) : undefined,
      ),
    );
  return rows.map((r) => r.id);
}

/**
 * Writes one booking after every check, inside the caller's transaction (which has locked the day). The day must be
 * taking bookings, the slot on the sitting's grid and free, the child not already with this teacher nor elsewhere at
 * that time, and the teacher one of the child's (unless the sitting is open to all). Audited.
 */
export async function insertBooking(
  tx: DbExecutor,
  context: AccessContext,
  input: {
    dayRow: DayRow;
    sitting: SittingRow;
    startsAt: string;
    studentId: string;
    groups: StudentGroups;
    guardianId: string | null;
  },
): Promise<{ id: string }> {
  const { dayRow, sitting } = input;
  const allowed: PtmDayStatus[] = ["open", "closed"];
  if (dayRow.status === "cancelled") throw new MeetingError("cancelled");
  if (!allowed.includes(dayRow.status)) throw new MeetingError("closed");
  if (
    !onGrid(
      sitting.startsAt,
      sitting.endsAt,
      dayRow.slotMinutes,
      input.startsAt,
    )
  )
    throw new MeetingError("slot");
  const startsAt = shortTime(input.startsAt);
  if (!sitting.openToAll) {
    const teachers = await teachersOfGroups(
      tx,
      context.tenantId,
      input.groups,
      dayRow.heldOn,
    );
    if (!teachers.has(sitting.staffId)) throw new MeetingError("not_teaching");
  }
  const active = await tx
    .select({
      sittingId: bk.sittingId,
      startsAt: bk.startsAt,
      studentId: bk.studentId,
    })
    .from(bk)
    .innerJoin(
      sit,
      and(eq(sit.tenantId, bk.tenantId), eq(sit.id, bk.sittingId)),
    )
    .where(
      and(
        eq(bk.tenantId, context.tenantId),
        eq(sit.dayId, dayRow.id),
        ne(bk.status, "cancelled"),
        or(eq(bk.sittingId, sitting.id), eq(bk.studentId, input.studentId)),
      ),
    );
  for (const b of active) {
    const sameSlot = shortTime(b.startsAt) === startsAt;
    if (b.sittingId === sitting.id && sameSlot)
      throw new MeetingError("slot_taken");
    if (b.sittingId === sitting.id && b.studentId === input.studentId)
      throw new MeetingError("child_booked");
    if (b.studentId === input.studentId && sameSlot)
      throw new MeetingError("same_time");
  }
  const [row] = await tx
    .insert(bk)
    .values({
      tenantId: context.tenantId,
      sittingId: sitting.id,
      startsAt,
      studentId: input.studentId,
      guardianId: input.guardianId,
      fromPortal: input.guardianId !== null,
      bookedByUserId: context.userId,
    })
    .returning({ id: bk.id });
  await writeAuditLog(tx, {
    ...auditBase(context),
    action: "ptm_booking.booked",
    resourceType: "ptm_booking",
    resourceId: row!.id,
    newValues: {
      dayId: dayRow.id,
      sittingId: sitting.id,
      startsAt,
      fromPortal: input.guardianId !== null,
    },
  });
  return row!;
}

/** Cancels a booked meeting (not one that took place). Audited. */
export async function cancelBookingRow(
  tx: DbExecutor,
  context: AccessContext,
  bookingId: string,
  byFamily: boolean,
): Promise<void> {
  const updated = await tx
    .update(bk)
    .set({
      status: "cancelled",
      cancelledAt: new Date(),
      cancelledByUserId: context.userId,
    })
    .where(
      and(
        eq(bk.tenantId, context.tenantId),
        eq(bk.id, bookingId),
        eq(bk.status, "booked"),
      ),
    )
    .returning({ id: bk.id });
  if (updated.length === 0) throw new MeetingError("not_found");
  await writeAuditLog(tx, {
    ...auditBase(context),
    action: "ptm_booking.cancelled",
    resourceType: "ptm_booking",
    resourceId: bookingId,
    newValues: { byFamily },
  });
}
