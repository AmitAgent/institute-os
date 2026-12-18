import { and, asc, desc, eq, gte, inArray, isNotNull, ne } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type { PtmBookingStatus, PtmDayStatus } from "@/lib/db/schema/meetings";
import { isUniqueViolation } from "@/modules/academics-school/shared";
import type { AccessContext } from "@/modules/identity-access/policy";
import { listMyChildren, myGuardianId } from "@/modules/parent-portal/children";
import { institutionToday } from "@/modules/staff/assignments";
import { groupsOfEnrollments } from "@/modules/student-portal/me";
import {
  MeetingError,
  bk,
  cancelBookingRow,
  day,
  enrollmentsInBranch,
  familyCanSee,
  familyMayBook,
  insertBooking,
  loadDay,
  loadSitting,
  sit,
  teachersOfGroups,
} from "./shared";
import { shortTime, slotTimes } from "./slots";

/**
 * Parent–teacher meetings in the parent portal (Phase 51, ADR-0059). Reached only through `@/modules/parent-portal`.
 *
 * - Which children: only this guardian's verified, active links (`listMyChildren`), worked out on every request.
 * - Which days: opened days in a branch where the child has an active enrollment visible to guardians, from today on.
 * - Which teachers: those who teach the child's current sections or batches on that day, plus sittings open to all.
 * - What a family sees of a teacher's day: free times only; never who else booked. Never the staff-only outcome note.
 * - Booking and cancelling: while the day is open and before the day itself. One meeting per child per teacher.
 */
const st = schema.staff;
const idSchema = z.uuid();

export type FamilyTeacher = {
  sittingId: string;
  teacherName: string;
  room: string | null;
  freeTimes: string[];
  /** This child's meeting with this teacher, if booked. */
  booked: { bookingId: string; time: string } | null;
};

export type FamilyMeetingDay = {
  dayId: string;
  title: string;
  heldOn: string;
  note: string | null;
  branchName: string;
  status: PtmDayStatus;
  canBook: boolean;
  children: {
    studentId: string;
    fullName: string;
    teachers: FamilyTeacher[];
  }[];
};

export type FamilyBooking = {
  bookingId: string;
  dayTitle: string;
  heldOn: string;
  dayStatus: PtmDayStatus;
  time: string;
  teacherName: string;
  room: string | null;
  studentName: string;
  status: PtmBookingStatus;
  canCancel: boolean;
};

type ChildEnrollments = {
  studentId: string;
  fullName: string;
  byBranch: Map<string, string[]>;
};

/** My children with their active, guardian-visible enrollments by branch. */
async function myChildrenByBranch(
  db: Database,
  context: AccessContext,
): Promise<ChildEnrollments[]> {
  const children = await listMyChildren(db, context);
  if (children.length === 0) return [];
  const en = schema.studentEnrollments;
  const rows = await db
    .select({ id: en.id, studentId: en.studentId, branchId: en.branchId })
    .from(en)
    .where(
      and(
        eq(en.tenantId, context.tenantId),
        inArray(
          en.studentId,
          children.map((c) => c.studentId),
        ),
        eq(en.status, "active"),
        eq(en.visibleToGuardians, true),
      ),
    );
  return children.map((c) => {
    const byBranch = new Map<string, string[]>();
    for (const r of rows.filter((r) => r.studentId === c.studentId))
      byBranch.set(r.branchId, [...(byBranch.get(r.branchId) ?? []), r.id]);
    return { studentId: c.studentId, fullName: c.fullName, byBranch };
  });
}

/** Meeting days my children can book, and every meeting booked for them. */
export async function listMyMeetings(
  db: Database,
  context: AccessContext,
): Promise<{ days: FamilyMeetingDay[]; bookings: FamilyBooking[] }> {
  const guardianId = await myGuardianId(db, context);
  if (!guardianId) return { days: [], bookings: [] };
  const children = await myChildrenByBranch(db, context);
  if (children.length === 0) return { days: [], bookings: [] };
  const today = await institutionToday(db, context.tenantId);
  const branchIds = [
    ...new Set(children.flatMap((c) => [...c.byBranch.keys()])),
  ];
  const days = branchIds.length
    ? await db
        .select({
          id: day.id,
          branchId: day.branchId,
          branchName: schema.branches.name,
          title: day.title,
          heldOn: day.heldOn,
          slotMinutes: day.slotMinutes,
          note: day.note,
          status: day.status,
          openedAt: day.openedAt,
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
            inArray(day.branchId, branchIds),
            ne(day.status, "draft"),
            isNotNull(day.openedAt),
            gte(day.heldOn, today),
          ),
        )
        .orderBy(asc(day.heldOn))
    : [];
  const dayViews: FamilyMeetingDay[] = [];
  for (const d of days.filter(familyCanSee)) {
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
      .where(and(eq(sit.tenantId, context.tenantId), eq(sit.dayId, d.id)))
      .orderBy(asc(st.fullName));
    const taken = sittings.length
      ? await db
          .select({
            id: bk.id,
            sittingId: bk.sittingId,
            startsAt: bk.startsAt,
            studentId: bk.studentId,
          })
          .from(bk)
          .where(
            and(
              eq(bk.tenantId, context.tenantId),
              inArray(
                bk.sittingId,
                sittings.map((s) => s.id),
              ),
              ne(bk.status, "cancelled"),
            ),
          )
      : [];
    const kids: FamilyMeetingDay["children"] = [];
    for (const c of children) {
      const enrollments = c.byBranch.get(d.branchId);
      if (!enrollments) continue;
      const teachers = await teachersOfGroups(
        db,
        context.tenantId,
        await groupsOfEnrollments(db, context.tenantId, enrollments),
        d.heldOn,
      );
      kids.push({
        studentId: c.studentId,
        fullName: c.fullName,
        teachers: sittings
          .filter((s) => s.openToAll || teachers.has(s.staffId))
          .map((s) => {
            const busy = new Set(
              taken
                .filter((b) => b.sittingId === s.id)
                .map((b) => shortTime(b.startsAt)),
            );
            const mine = taken.find(
              (b) => b.sittingId === s.id && b.studentId === c.studentId,
            );
            return {
              sittingId: s.id,
              teacherName: s.teacherName,
              room: s.room,
              freeTimes: slotTimes(s.startsAt, s.endsAt, d.slotMinutes).filter(
                (t) => !busy.has(t),
              ),
              booked: mine
                ? { bookingId: mine.id, time: shortTime(mine.startsAt) }
                : null,
            };
          }),
      });
    }
    if (kids.length === 0) continue;
    dayViews.push({
      dayId: d.id,
      title: d.title,
      heldOn: d.heldOn,
      note: d.note,
      branchName: d.branchName,
      status: d.status,
      canBook: familyMayBook(d, today),
      children: kids,
    });
  }
  const bookingRows = await db
    .select({
      bookingId: bk.id,
      dayTitle: day.title,
      heldOn: day.heldOn,
      dayStatus: day.status,
      time: bk.startsAt,
      teacherName: st.fullName,
      room: sit.room,
      studentName: schema.students.fullName,
      status: bk.status,
    })
    .from(bk)
    .innerJoin(
      sit,
      and(eq(sit.tenantId, bk.tenantId), eq(sit.id, bk.sittingId)),
    )
    .innerJoin(day, and(eq(day.tenantId, sit.tenantId), eq(day.id, sit.dayId)))
    .innerJoin(st, and(eq(st.tenantId, sit.tenantId), eq(st.id, sit.staffId)))
    .innerJoin(
      schema.students,
      and(
        eq(schema.students.tenantId, bk.tenantId),
        eq(schema.students.id, bk.studentId),
      ),
    )
    .where(
      and(
        eq(bk.tenantId, context.tenantId),
        inArray(
          bk.studentId,
          children.map((c) => c.studentId),
        ),
      ),
    )
    .orderBy(desc(day.heldOn), asc(bk.startsAt))
    .limit(100);
  return {
    days: dayViews,
    bookings: bookingRows.map((b) => ({
      ...b,
      time: shortTime(b.time),
      canCancel:
        b.status === "booked" &&
        familyMayBook({ status: b.dayStatus, heldOn: b.heldOn }, today),
    })),
  };
}

/** A parent books a meeting for one of their own children with one of the child's teachers. */
export async function bookMyMeeting(
  db: Database,
  context: AccessContext,
  input: { sittingId: string; startsAt: string; studentId: string },
): Promise<{ id: string }> {
  const guardianId = await myGuardianId(db, context);
  if (!guardianId) throw new MeetingError("no_guardian");
  if (
    !idSchema.safeParse(input.sittingId).success ||
    !idSchema.safeParse(input.studentId).success
  )
    throw new MeetingError("not_found");
  const children = await myChildrenByBranch(db, context);
  const child = children.find((c) => c.studentId === input.studentId);
  if (!child) throw new MeetingError("child");
  const today = await institutionToday(db, context.tenantId);
  try {
    return await db.transaction(async (tx) => {
      const s = await loadSitting(tx, context.tenantId, input.sittingId);
      const row = s ? await loadDay(tx, context.tenantId, s.dayId, true) : null;
      if (!s || !row || !familyCanSee(row)) throw new MeetingError("not_found");
      if (row.status === "cancelled") throw new MeetingError("cancelled");
      if (row.status !== "open") throw new MeetingError("closed");
      if (!familyMayBook(row, today)) throw new MeetingError("too_late");
      const enrollments = await enrollmentsInBranch(
        tx,
        context.tenantId,
        child.studentId,
        row.branchId,
        true,
      );
      if (enrollments.length === 0) throw new MeetingError("not_found");
      return insertBooking(tx, context, {
        dayRow: row,
        sitting: s,
        startsAt: input.startsAt,
        studentId: child.studentId,
        groups: await groupsOfEnrollments(
          tx as Database,
          context.tenantId,
          enrollments,
        ),
        guardianId,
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

/** A parent cancels a meeting booked for one of their children, while the day is open and before it. */
export async function cancelMyMeeting(
  db: Database,
  context: AccessContext,
  bookingId: string,
): Promise<void> {
  const guardianId = await myGuardianId(db, context);
  if (!guardianId) throw new MeetingError("no_guardian");
  if (!idSchema.safeParse(bookingId).success)
    throw new MeetingError("not_found");
  const children = await listMyChildren(db, context);
  const today = await institutionToday(db, context.tenantId);
  await db.transaction(async (tx) => {
    const [b] = await tx
      .select({
        studentId: bk.studentId,
        sittingId: bk.sittingId,
        status: bk.status,
      })
      .from(bk)
      .where(and(eq(bk.tenantId, context.tenantId), eq(bk.id, bookingId)))
      .for("update");
    if (!b || !children.some((c) => c.studentId === b.studentId))
      throw new MeetingError("not_found");
    const s = await loadSitting(tx, context.tenantId, b.sittingId);
    const row = s ? await loadDay(tx, context.tenantId, s.dayId) : null;
    if (!row) throw new MeetingError("not_found");
    if (row.status === "cancelled") throw new MeetingError("cancelled");
    if (!familyMayBook(row, today))
      throw new MeetingError(row.status === "open" ? "too_late" : "closed");
    if (b.status !== "booked") throw new MeetingError("not_found");
    await cancelBookingRow(tx, context, bookingId, true);
  });
}
