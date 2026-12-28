import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  lte,
  gte,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import type { LeaveStatus, StaffAttendanceStatus } from "@/lib/db/schema/staff";
import { STAFF_ATTENDANCE_STATUSES } from "@/lib/db/schema/staff";
import { writeAuditLog, type DbExecutor } from "@/modules/audit";
import { auditBase, branchVisibility } from "@/modules/academics-school/shared";
import {
  AccessDeniedError,
  assertCan,
  can,
  canAccessBranch,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { createTask } from "@/modules/tasks-approvals/tasks";
import { institutionToday } from "./assignments";
import { idSchema, isoDate } from "./validators";

/**
 * Staff attendance, leave and substitutes (Phase 44, ADR-0052).
 *
 * - Leave is asked for by the person (`leave.request`) or by a decider for them, and decided by SOMEONE ELSE with
 *   `leave.decide` in the leave's branch (the staff member's home branch). One person's requested and approved leave
 *   never overlap (trigger). A leave type may carry a yearly allowance in half days.
 * - On approval, the decider sees the absent teacher's published timetable slots and teaching groups for the leave's
 *   days, and assigns a substitute per group: a `substitute` teacher assignment dated inside the leave. It counts for
 *   "teaches this group" (attendance) only while the leave stays approved, and never for subject questions such as
 *   marks. The substitute gets a task telling them what to cover.
 * - Staff attendance is one row per person and day. Approved leave shows as leave on days nobody marked.
 */
const lr = schema.leaveRequests;
const lt = schema.leaveTypes;
const sa = schema.staffAttendance;
const st = schema.staff;
const ta = schema.teacherAssignments;

export class LeaveError extends Error {
  constructor(
    readonly reason:
      | "no_staff"
      | "type"
      | "balance"
      | "overlap"
      | "self"
      | "state"
      | "dates"
      | "substitute"
      | "group"
      | "future",
  ) {
    super(
      {
        no_staff:
          "Your sign-in is not linked to a staff record. Ask the office to link it.",
        type: "Choose a leave type that exists and is not archived.",
        balance: "This is more leave of this type than is left for the year.",
        overlap: "This overlaps leave already asked for or approved.",
        self: "You cannot decide your own leave.",
        state: "This leave has already been decided or cancelled.",
        dates:
          "The last day cannot be before the first day, and a half day is one day.",
        substitute:
          "Choose a substitute who works in this branch and program on those days and is not on leave.",
        group:
          "That class is not one the absent teacher takes during this leave.",
        future: "Attendance cannot be marked for a future day.",
      }[reason],
    );
    this.name = "LeaveError";
  }
}

const reasonSchema = z
  .string()
  .trim()
  .min(3, "Give a reason of at least 3 characters.")
  .max(500, "Use at most 500 characters.");

/** The caller's own staff record, if their membership is linked to one. */
export async function myStaffRecord(
  db: DbExecutor,
  context: AccessContext,
): Promise<{ id: string; homeBranchId: string; fullName: string } | null> {
  const [row] = await db
    .select({ id: st.id, homeBranchId: st.homeBranchId, fullName: st.fullName })
    .from(st)
    .where(
      and(
        eq(st.tenantId, context.tenantId),
        eq(st.membershipId, context.membershipId),
        isNull(st.archivedAt),
      ),
    );
  return row ?? null;
}

async function staffRecord(
  db: DbExecutor,
  context: AccessContext,
  staffId: string,
) {
  const [row] = await db
    .select({
      id: st.id,
      homeBranchId: st.homeBranchId,
      fullName: st.fullName,
      membershipId: st.membershipId,
    })
    .from(st)
    .where(
      and(
        eq(st.tenantId, context.tenantId),
        eq(st.id, staffId),
        isNull(st.archivedAt),
      ),
    );
  return row ?? null;
}

// ---------------------------------------------------------------- leave types

const leaveTypeSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Give the type a name.")
    .max(60, "Use at most 60 characters."),
  yearlyAllowanceDays: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? null : v),
    z.coerce
      .number("Enter a number of days.")
      .min(0, "Enter a number of days.")
      .max(365, "Use at most 365 days.")
      .refine((n) => Number.isInteger(n * 2), "Use whole or half days.")
      .nullable(),
  ),
  paid: z.boolean().default(true),
});

export async function createLeaveType(
  db: Database,
  context: AccessContext,
  input: z.input<typeof leaveTypeSchema>,
): Promise<{ id: string }> {
  assertCan(context, "leave.decide");
  const data = leaveTypeSchema.parse(input);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(lt)
      .values({
        tenantId: context.tenantId,
        name: data.name,
        yearlyAllowanceHalves:
          data.yearlyAllowanceDays === null
            ? null
            : data.yearlyAllowanceDays * 2,
        paid: data.paid,
      })
      .onConflictDoNothing()
      .returning({ id: lt.id });
    if (!row) {
      const [existing] = await tx
        .select({ id: lt.id })
        .from(lt)
        .where(
          and(
            eq(lt.tenantId, context.tenantId),
            sql`lower(${lt.name}) = lower(${data.name})`,
          ),
        );
      return { id: existing!.id };
    }
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "leave_type.created",
      resourceType: "leave_type",
      resourceId: row.id,
      newValues: data,
    });
    return row;
  });
}

/** Whether days of this type are paid. It counts for salaries not paid yet (ADR-0109). Audited. */
export async function setLeaveTypePaid(
  db: Database,
  context: AccessContext,
  input: { typeId: string; paid: boolean },
): Promise<void> {
  assertCan(context, "leave.decide");
  const id = idSchema.safeParse(input.typeId);
  if (!id.success) throw new LeaveError("type");
  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(lt)
      .set({ paid: input.paid })
      .where(
        and(
          eq(lt.tenantId, context.tenantId),
          eq(lt.id, id.data),
          ne(lt.paid, input.paid),
        ),
      )
      .returning({ id: lt.id });
    if (!row) return;
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "leave_type.paid_changed",
      resourceType: "leave_type",
      resourceId: row.id,
      newValues: { paid: input.paid },
    });
  });
}

export async function archiveLeaveType(
  db: Database,
  context: AccessContext,
  typeId: string,
): Promise<void> {
  assertCan(context, "leave.decide");
  const id = idSchema.safeParse(typeId);
  if (!id.success) throw new LeaveError("type");
  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(lt)
      .set({ archivedAt: new Date() })
      .where(
        and(
          eq(lt.tenantId, context.tenantId),
          eq(lt.id, id.data),
          isNull(lt.archivedAt),
        ),
      )
      .returning({ id: lt.id });
    if (!row) return;
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "leave_type.archived",
      resourceType: "leave_type",
      resourceId: row.id,
    });
  });
}

export type LeaveTypeView = {
  id: string;
  name: string;
  yearlyAllowanceHalves: number | null;
  paid: boolean;
};

export async function listLeaveTypes(
  db: Database,
  context: AccessContext,
): Promise<LeaveTypeView[]> {
  if (!can(context, "leave.request") && !can(context, "leave.decide"))
    throw new AccessDeniedError();
  return db
    .select({
      id: lt.id,
      name: lt.name,
      yearlyAllowanceHalves: lt.yearlyAllowanceHalves,
      paid: lt.paid,
    })
    .from(lt)
    .where(and(eq(lt.tenantId, context.tenantId), isNull(lt.archivedAt)))
    .orderBy(asc(lt.name));
}

/** Half days of a type used (requested or approved) by one person in the calendar year of `day`. */
async function usedHalves(
  db: DbExecutor,
  tenantId: string,
  staffId: string,
  typeId: string,
  day: string,
): Promise<number> {
  const [row] = await db
    .select({ n: sql<string>`coalesce(sum(${lr.halves}), 0)::text` })
    .from(lr)
    .where(
      and(
        eq(lr.tenantId, tenantId),
        eq(lr.staffId, staffId),
        eq(lr.typeId, typeId),
        inArray(lr.status, ["requested", "approved"]),
        sql`extract(year from ${lr.startsOn}) = extract(year from ${day}::date)`,
      ),
    );
  return Number(row?.n ?? 0);
}

/** What is left of each type with an allowance, for one person, this calendar year. */
export async function leaveBalances(
  db: Database,
  context: AccessContext,
  staffId?: string,
): Promise<
  {
    typeId: string;
    name: string;
    allowanceHalves: number;
    usedHalves: number;
  }[]
> {
  const own = await myStaffRecord(db, context);
  const target = staffId ?? own?.id;
  if (!target) return [];
  if (target !== own?.id) {
    assertCan(context, "leave.decide");
    const record = await staffRecord(db, context, target);
    if (!record || !canAccessBranch(context, record.homeBranchId)) return [];
  }
  const today = await institutionToday(db, context.tenantId);
  const types = (await listLeaveTypes(db, context)).filter(
    (t) => t.yearlyAllowanceHalves !== null,
  );
  const out = [];
  for (const t of types)
    out.push({
      typeId: t.id,
      name: t.name,
      allowanceHalves: t.yearlyAllowanceHalves!,
      usedHalves: await usedHalves(db, context.tenantId, target, t.id, today),
    });
  return out;
}

// ---------------------------------------------------------------- requests

export const leaveSchema = z
  .object({
    staffId: z.preprocess(
      (v) => (v === "" ? undefined : v),
      idSchema.optional(),
    ),
    typeId: idSchema,
    startsOn: isoDate,
    endsOn: z.preprocess((v) => (v === "" ? undefined : v), isoDate.optional()),
    halfDay: z.boolean().default(false),
    reason: reasonSchema,
  })
  .transform((v) => ({ ...v, endsOn: v.endsOn ?? v.startsOn }));
export type LeaveInput = z.input<typeof leaveSchema>;

const halvesOf = (startsOn: string, endsOn: string, halfDay: boolean) =>
  halfDay
    ? 1
    : 2 *
      (Math.round(
        (Date.parse(`${endsOn}T00:00:00Z`) -
          Date.parse(`${startsOn}T00:00:00Z`)) /
          86_400_000,
      ) +
        1);

/**
 * Asks for leave: your own (`leave.request`), or for a colleague in your branches (`leave.decide`). Refused when it
 * overlaps other live leave or goes past the type's yearly allowance. Audited.
 */
export async function requestLeave(
  db: Database,
  context: AccessContext,
  input: LeaveInput,
): Promise<{ id: string }> {
  const data = leaveSchema.parse(input);
  if (
    data.endsOn < data.startsOn ||
    (data.halfDay && data.endsOn !== data.startsOn)
  )
    throw new LeaveError("dates");
  return db.transaction(async (tx) => {
    const own = await myStaffRecord(tx, context);
    let target: { id: string; homeBranchId: string } | null;
    if (!data.staffId || data.staffId === own?.id) {
      assertCan(context, "leave.request");
      if (!own) throw new LeaveError("no_staff");
      target = own;
    } else {
      assertCan(context, "leave.decide");
      target = await staffRecord(tx, context, data.staffId);
      if (!target || !canAccessBranch(context, target.homeBranchId))
        throw new LeaveError("no_staff");
    }
    const [type] = await tx
      .select({ id: lt.id, allowance: lt.yearlyAllowanceHalves })
      .from(lt)
      .where(
        and(
          eq(lt.tenantId, context.tenantId),
          eq(lt.id, data.typeId),
          isNull(lt.archivedAt),
        ),
      );
    if (!type) throw new LeaveError("type");
    const halves = halvesOf(data.startsOn, data.endsOn, data.halfDay);
    // Lock the person so two requests for the same allowance queue up.
    await tx
      .select({ id: st.id })
      .from(st)
      .where(and(eq(st.tenantId, context.tenantId), eq(st.id, target.id)))
      .for("update");
    if (type.allowance !== null) {
      const used = await usedHalves(
        tx,
        context.tenantId,
        target.id,
        type.id,
        data.startsOn,
      );
      if (used + halves > type.allowance) throw new LeaveError("balance");
    }
    let row: { id: string } | undefined;
    try {
      [row] = await tx
        .insert(lr)
        .values({
          tenantId: context.tenantId,
          staffId: target.id,
          branchId: target.homeBranchId,
          typeId: type.id,
          startsOn: data.startsOn,
          endsOn: data.endsOn,
          halfDay: data.halfDay,
          halves,
          reason: data.reason,
          requestedByUserId: context.userId,
        })
        .returning({ id: lr.id });
    } catch (error) {
      if (constraintName(error) === "leave_requests_no_overlap")
        throw new LeaveError("overlap");
      throw error;
    }
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "leave.requested",
      resourceType: "leave_request",
      resourceId: row!.id,
      newValues: {
        staffId: target.id,
        startsOn: data.startsOn,
        endsOn: data.endsOn,
        halves,
      },
    });
    return row!;
  });
}

function constraintName(error: unknown): string | undefined {
  const e = error as { constraint?: string; cause?: { constraint?: string } };
  return e?.constraint ?? e?.cause?.constraint;
}

async function lockLeave(
  tx: DbExecutor,
  context: AccessContext,
  leaveId: string,
) {
  const id = idSchema.safeParse(leaveId);
  if (!id.success) return null;
  const [row] = await tx
    .select()
    .from(lr)
    .where(and(eq(lr.tenantId, context.tenantId), eq(lr.id, id.data)))
    .for("update");
  return row ?? null;
}

/** Approves or rejects leave (`leave.decide`, its branch, never your own). Audited. */
export async function decideLeave(
  db: Database,
  context: AccessContext,
  input: { leaveId: string; decision: "approve" | "reject"; note?: string },
): Promise<void> {
  assertCan(context, "leave.decide");
  const note = z
    .string()
    .trim()
    .max(500)
    .transform((v) => (v === "" ? null : v))
    .parse(input.note ?? "");
  await db.transaction(async (tx) => {
    const row = await lockLeave(tx, context, input.leaveId);
    if (!row || !canAccessBranch(context, row.branchId))
      throw new LeaveError("state");
    const own = await myStaffRecord(tx, context);
    if (row.requestedByUserId === context.userId || row.staffId === own?.id)
      throw new LeaveError("self");
    if (row.status !== "requested") throw new LeaveError("state");
    const status = input.decision === "approve" ? "approved" : "rejected";
    await tx
      .update(lr)
      .set({
        status,
        decidedByUserId: context.userId,
        decidedAt: new Date(),
        decisionNote: note,
      })
      .where(eq(lr.id, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: `leave.${status}`,
      resourceType: "leave_request",
      resourceId: row.id,
      reason: note,
    });
  });
}

/**
 * Cancels leave: the person who asked (or the staff member), or a decider in its branch. Cancelling approved leave
 * ends its substitutes (they stop counting at once, because a substitute counts only while its leave is approved).
 */
export async function cancelLeave(
  db: Database,
  context: AccessContext,
  leaveId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const row = await lockLeave(tx, context, leaveId);
    if (!row) throw new LeaveError("state");
    const own = await myStaffRecord(tx, context);
    const mine =
      row.requestedByUserId === context.userId || row.staffId === own?.id;
    if (
      !mine &&
      !(can(context, "leave.decide") && canAccessBranch(context, row.branchId))
    )
      throw new LeaveError("state");
    if (row.status !== "requested" && row.status !== "approved")
      throw new LeaveError("state");
    await tx.update(lr).set({ status: "cancelled" }).where(eq(lr.id, row.id));
    const today = await institutionToday(tx, context.tenantId);
    await tx
      .update(ta)
      .set({
        endsOn: sql`greatest(${ta.startsOn}, least(${ta.endsOn}, ${today}::date))`,
        endedAt: new Date(),
        endedByUserId: context.userId,
      })
      .where(
        and(
          eq(ta.tenantId, context.tenantId),
          eq(ta.leaveRequestId, row.id),
          isNull(ta.endedAt),
        ),
      );
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "leave.cancelled",
      resourceType: "leave_request",
      resourceId: row.id,
    });
  });
}

export type LeaveView = {
  id: string;
  staffId: string;
  staffName: string;
  branchId: string;
  typeName: string;
  startsOn: string;
  endsOn: string;
  halfDay: boolean;
  halves: number;
  reason: string;
  status: LeaveStatus;
  requestedByUserId: string;
  requestedByName: string;
  decidedByName: string | null;
  decisionNote: string | null;
  createdAt: Date;
};

/** Leave I may see: everything in my branches with `leave.decide`, otherwise my own. Live first. */
export async function listLeave(
  db: Database,
  context: AccessContext,
  filter: { mine?: boolean; status?: LeaveStatus; leaveId?: string } = {},
): Promise<LeaveView[]> {
  const own = await myStaffRecord(db, context);
  const decider = can(context, "leave.decide") && !filter.mine;
  if (!decider && !can(context, "leave.request")) throw new AccessDeniedError();
  if (!decider && !own) return [];
  const requester = alias(schema.users, "requester");
  const decidedBy = alias(schema.users, "decided_by");
  let scope: SQL | undefined;
  if (decider) scope = branchVisibility(context, lr.branchId);
  else scope = eq(lr.staffId, own!.id);
  const rows = await db
    .select({
      l: lr,
      staffName: st.fullName,
      typeName: lt.name,
      requestedByName: requester.name,
      decidedByName: decidedBy.name,
    })
    .from(lr)
    .innerJoin(st, and(eq(st.tenantId, lr.tenantId), eq(st.id, lr.staffId)))
    .innerJoin(lt, and(eq(lt.tenantId, lr.tenantId), eq(lt.id, lr.typeId)))
    .innerJoin(requester, eq(requester.id, lr.requestedByUserId))
    .leftJoin(decidedBy, eq(decidedBy.id, lr.decidedByUserId))
    .where(
      and(
        eq(lr.tenantId, context.tenantId),
        scope,
        filter.status ? eq(lr.status, filter.status) : undefined,
        filter.leaveId && idSchema.safeParse(filter.leaveId).success
          ? eq(lr.id, filter.leaveId)
          : undefined,
      ),
    )
    .orderBy(sql`(${lr.status} = 'requested') desc`, desc(lr.startsOn))
    .limit(300);
  return rows.map(({ l, ...r }) => ({
    id: l.id,
    staffId: l.staffId,
    staffName: r.staffName,
    branchId: l.branchId,
    typeName: r.typeName,
    startsOn: l.startsOn,
    endsOn: l.endsOn,
    halfDay: l.halfDay,
    halves: l.halves,
    reason: l.reason,
    status: l.status,
    requestedByUserId: l.requestedByUserId,
    requestedByName: r.requestedByName,
    decidedByName: r.decidedByName,
    decisionNote: l.decisionNote,
    createdAt: l.createdAt,
  }));
}

// ---------------------------------------------------------------- affected work and substitutes

export type CoverGroup = {
  key: string;
  sectionId: string | null;
  batchId: string | null;
  subjectId: string | null;
  groupName: string;
  subjectName: string | null;
  branchProgramId: string;
  /** Published slots of the absent teacher in this group and subject, per day of the leave. */
  slots: { day: string; startsAt: string; endsAt: string }[];
  /** True when the absent teacher takes this group's attendance (class teacher). */
  register: boolean;
  substitutes: {
    id: string;
    staffName: string;
    startsOn: string;
    endsOn: string;
  }[];
};

function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  const end = Date.parse(`${to}T00:00:00Z`);
  for (
    let d = Date.parse(`${from}T00:00:00Z`);
    d <= end && out.length < 62;
    d += 86_400_000
  )
    out.push(new Date(d).toISOString().slice(0, 10));
  return out;
}
const isoWeekday = (day: string) => {
  const w = new Date(`${day}T00:00:00Z`).getUTCDay();
  return w === 0 ? 7 : w;
};

/**
 * What the absent teacher would have taught during an approved leave (`leave.decide`): their published timetable
 * slots per day, grouped by class or batch and subject, plus the registers they keep as class teacher, with the
 * substitutes already assigned.
 */
export async function leaveCover(
  db: Database,
  context: AccessContext,
  leaveId: string,
): Promise<{ leave: LeaveView; groups: CoverGroup[] } | null> {
  assertCan(context, "leave.decide");
  const [leave] = await listLeave(db, context, { leaveId });
  if (!leave || leave.status !== "approved") return null;
  const sl = schema.timetableSlots;
  const sec = schema.schoolSections;
  const cls = schema.schoolClasses;
  const bat = schema.coachingBatches;
  const sub = schema.subjects;
  const groupName = sql<string>`coalesce(${cls.name} || ' ' || ${sec.name}, ${bat.name})`;
  const slots = await db
    .select({
      sectionId: sl.sectionId,
      batchId: sl.batchId,
      subjectId: sl.subjectId,
      weekday: sl.weekday,
      startsAt: sl.startsAt,
      endsAt: sl.endsAt,
      branchProgramId: sl.branchProgramId,
      groupName,
      subjectName: sub.name,
    })
    .from(sl)
    .leftJoin(sec, and(eq(sec.tenantId, sl.tenantId), eq(sec.id, sl.sectionId)))
    .leftJoin(cls, and(eq(cls.tenantId, sec.tenantId), eq(cls.id, sec.classId)))
    .leftJoin(bat, and(eq(bat.tenantId, sl.tenantId), eq(bat.id, sl.batchId)))
    .leftJoin(sub, and(eq(sub.tenantId, sl.tenantId), eq(sub.id, sl.subjectId)))
    .where(
      and(
        eq(sl.tenantId, context.tenantId),
        eq(sl.staffId, leave.staffId),
        eq(sl.status, "published"),
      ),
    )
    .orderBy(asc(sl.weekday), asc(sl.startsAt));
  const registers = await db
    .select({
      sectionId: ta.sectionId,
      branchProgramId: ta.branchProgramId,
      groupName: sql<string>`${cls.name} || ' ' || ${sec.name}`,
    })
    .from(ta)
    .innerJoin(
      sec,
      and(eq(sec.tenantId, ta.tenantId), eq(sec.id, ta.sectionId)),
    )
    .innerJoin(
      cls,
      and(eq(cls.tenantId, sec.tenantId), eq(cls.id, sec.classId)),
    )
    .where(
      and(
        eq(ta.tenantId, context.tenantId),
        eq(ta.staffId, leave.staffId),
        eq(ta.kind, "class_teacher"),
        lte(ta.startsOn, leave.endsOn),
        or(isNull(ta.endsOn), gte(ta.endsOn, leave.startsOn)),
      ),
    );
  const days = daysBetween(leave.startsOn, leave.endsOn);
  const groups = new Map<string, CoverGroup>();
  const keyOf = (s: string | null, b: string | null, subj: string | null) =>
    `${s ?? ""}|${b ?? ""}|${subj ?? ""}`;
  for (const slot of slots) {
    const onDays = days.filter((d) => isoWeekday(d) === slot.weekday);
    if (onDays.length === 0) continue;
    const key = keyOf(slot.sectionId, slot.batchId, slot.subjectId);
    const g = groups.get(key) ?? {
      key,
      sectionId: slot.sectionId,
      batchId: slot.batchId,
      subjectId: slot.subjectId,
      groupName: slot.groupName ?? "",
      subjectName: slot.subjectName,
      branchProgramId: slot.branchProgramId,
      slots: [],
      register: false,
      substitutes: [],
    };
    for (const day of onDays)
      g.slots.push({ day, startsAt: slot.startsAt, endsAt: slot.endsAt });
    groups.set(key, g);
  }
  for (const r of registers) {
    const key = keyOf(r.sectionId, null, null);
    const g = groups.get(key) ?? {
      key,
      sectionId: r.sectionId,
      batchId: null,
      subjectId: null,
      groupName: r.groupName ?? "",
      subjectName: null,
      branchProgramId: r.branchProgramId,
      slots: [],
      register: true,
      substitutes: [],
    };
    g.register = true;
    groups.set(key, g);
  }
  const subs = await db
    .select({
      id: ta.id,
      sectionId: ta.sectionId,
      batchId: ta.batchId,
      subjectId: ta.subjectId,
      staffName: st.fullName,
      startsOn: ta.startsOn,
      endsOn: ta.endsOn,
    })
    .from(ta)
    .innerJoin(st, and(eq(st.tenantId, ta.tenantId), eq(st.id, ta.staffId)))
    .where(
      and(
        eq(ta.tenantId, context.tenantId),
        eq(ta.leaveRequestId, leave.id),
        isNull(ta.endedAt),
      ),
    );
  for (const s of subs) {
    const g = groups.get(keyOf(s.sectionId, s.batchId, s.subjectId));
    g?.substitutes.push({
      id: s.id,
      staffName: s.staffName,
      startsOn: s.startsOn,
      endsOn: s.endsOn!,
    });
  }
  for (const g of groups.values())
    g.slots.sort(
      (a, b) =>
        a.day.localeCompare(b.day) || a.startsAt.localeCompare(b.startsAt),
    );
  return { leave, groups: [...groups.values()] };
}

const substituteSchema = z.object({
  leaveId: idSchema,
  groupKey: z.string().max(120),
  substituteStaffId: idSchema,
  startsOn: z.preprocess((v) => (v === "" ? undefined : v), isoDate.optional()),
  endsOn: z.preprocess((v) => (v === "" ? undefined : v), isoDate.optional()),
});

/**
 * Assigns a substitute for one group of an approved leave (`leave.decide`): a `substitute` teacher assignment dated
 * inside the leave (default: all of it). The substitute must work in the group's branch and program on those days and
 * not be on leave then. They get a task describing the cover (when the decider may assign tasks). Audited.
 */
export async function assignSubstitute(
  db: Database,
  context: AccessContext,
  input: z.input<typeof substituteSchema>,
): Promise<{ id: string; status: "created" | "existing" }> {
  assertCan(context, "leave.decide");
  const data = substituteSchema.parse(input);
  const cover = await leaveCover(db, context, data.leaveId);
  if (!cover) throw new LeaveError("state");
  const group = cover.groups.find((g) => g.key === data.groupKey);
  if (!group) throw new LeaveError("group");
  const startsOn = data.startsOn ?? cover.leave.startsOn;
  const endsOn = data.endsOn ?? cover.leave.endsOn;
  if (
    startsOn > endsOn ||
    startsOn < cover.leave.startsOn ||
    endsOn > cover.leave.endsOn
  )
    throw new LeaveError("dates");
  const result = await db.transaction(async (tx) => {
    const sub = await staffRecord(tx, context, data.substituteStaffId);
    if (!sub || sub.id === cover.leave.staffId)
      throw new LeaveError("substitute");
    const sas = schema.staffAssignments;
    const [works] = await tx
      .select({ branchId: sas.branchId })
      .from(sas)
      .where(
        and(
          eq(sas.tenantId, context.tenantId),
          eq(sas.staffId, sub.id),
          eq(sas.branchProgramId, group.branchProgramId),
          lte(sas.startsOn, startsOn),
          or(isNull(sas.endsOn), gte(sas.endsOn, endsOn)),
        ),
      );
    if (!works || !canAccessBranch(context, works.branchId))
      throw new LeaveError("substitute");
    const [away] = await tx
      .select({ id: lr.id })
      .from(lr)
      .where(
        and(
          eq(lr.tenantId, context.tenantId),
          eq(lr.staffId, sub.id),
          eq(lr.status, "approved"),
          lte(lr.startsOn, endsOn),
          gte(lr.endsOn, startsOn),
        ),
      );
    if (away) throw new LeaveError("substitute");
    const sameGroup = and(
      group.sectionId
        ? eq(ta.sectionId, group.sectionId)
        : isNull(ta.sectionId),
      group.batchId ? eq(ta.batchId, group.batchId) : isNull(ta.batchId),
      group.subjectId
        ? eq(ta.subjectId, group.subjectId)
        : isNull(ta.subjectId),
    );
    const [existing] = await tx
      .select({ id: ta.id })
      .from(ta)
      .where(
        and(
          eq(ta.tenantId, context.tenantId),
          eq(ta.leaveRequestId, cover.leave.id),
          eq(ta.staffId, sub.id),
          sameGroup,
          isNull(ta.endedAt),
        ),
      );
    if (existing) return { id: existing.id, status: "existing" as const, sub };
    let courseId: string | null = null;
    if (group.batchId) {
      const [b] = await tx
        .select({ courseId: schema.coachingBatches.courseId })
        .from(schema.coachingBatches)
        .where(
          and(
            eq(schema.coachingBatches.tenantId, context.tenantId),
            eq(schema.coachingBatches.id, group.batchId),
          ),
        );
      courseId = b?.courseId ?? null;
    }
    const [row] = await tx
      .insert(ta)
      .values({
        tenantId: context.tenantId,
        staffId: sub.id,
        kind: "substitute",
        branchProgramId: group.branchProgramId,
        branchId: works.branchId,
        sectionId: group.sectionId,
        batchId: group.batchId,
        courseId,
        subjectId: group.subjectId,
        startsOn,
        endsOn,
        leaveRequestId: cover.leave.id,
        createdByUserId: context.userId,
      })
      .returning({ id: ta.id });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "substitute.assigned",
      resourceType: "leave_request",
      resourceId: cover.leave.id,
      newValues: {
        teacherAssignmentId: row!.id,
        substituteStaffId: sub.id,
        startsOn,
        endsOn,
      },
    });
    return { id: row!.id, status: "created" as const, sub };
  });
  // Whoever may assign a substitute may tell them, with or without `tasks.manage`, also while the institute is blocked
  // (Phase 113): a substitute who is not told does not come.
  if (result.status === "created" && result.sub.membershipId) {
    const times = group.slots
      .slice(0, 20)
      .map((s) => `${s.day} ${s.startsAt.slice(0, 5)}–${s.endsAt.slice(0, 5)}`)
      .join(", ");
    const teller: AccessContext = {
      ...context,
      permissions: new Set([...context.permissions, "tasks.manage"]),
    };
    await createTask(db, teller, {
      title:
        `Cover ${group.groupName}${group.subjectName ? ` ${group.subjectName}` : ""}, ${startsOn} to ${endsOn}`.slice(
          0,
          200,
        ),
      description: [
        `You are the substitute for ${cover.leave.staffName}.`,
        group.register ? "Take the class register on these days." : "",
        times ? `Periods: ${times}.` : "",
      ]
        .filter(Boolean)
        .join(" "),
      assigneeMembershipId: result.sub.membershipId,
      branchId: "",
      dueOn: startsOn,
      priority: "normal",
      requiresReview: false,
      resourceType: "",
      resourceId: "",
    }).catch(() => undefined);
  }
  return { id: result.id, status: result.status };
}

/** Staff who could cover a group: working in its branch and program for the dates and not on approved leave. */
export async function substituteChoices(
  db: Database,
  context: AccessContext,
  leave: LeaveView,
  branchProgramId: string,
): Promise<{ id: string; name: string }[]> {
  assertCan(context, "leave.decide");
  const sas = schema.staffAssignments;
  return db
    .selectDistinct({ id: st.id, name: st.fullName })
    .from(st)
    .innerJoin(sas, and(eq(sas.tenantId, st.tenantId), eq(sas.staffId, st.id)))
    .where(
      and(
        eq(st.tenantId, context.tenantId),
        isNull(st.archivedAt),
        ne(st.employmentStatus, "left"),
        ne(st.id, leave.staffId),
        eq(sas.branchProgramId, branchProgramId),
        lte(sas.startsOn, leave.startsOn),
        or(isNull(sas.endsOn), gte(sas.endsOn, leave.endsOn)),
        branchVisibility(context, sas.branchId),
        sql`not exists (select 1 from ${lr} where ${lr.tenantId} = ${st.tenantId} and ${lr.staffId} = ${st.id}
          and ${lr.status} = 'approved' and ${lr.startsOn} <= ${leave.endsOn} and ${lr.endsOn} >= ${leave.startsOn})`,
      ),
    )
    .orderBy(asc(st.fullName));
}

// ---------------------------------------------------------------- staff attendance

const markSchema = z.object({
  staffId: z.preprocess((v) => (v === "" ? undefined : v), idSchema.optional()),
  day: isoDate,
  status: z.enum(STAFF_ATTENDANCE_STATUSES, "Choose a status."),
  note: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().trim().max(300).optional(),
  ),
});

/**
 * Marks one person's day: your own today (`leave.request`), or anyone's in your branches on or before today
 * (`staff_attendance.mark`). Marking again corrects the day. Audited.
 */
export async function markStaffAttendance(
  db: Database,
  context: AccessContext,
  input: z.input<typeof markSchema>,
): Promise<void> {
  const data = markSchema.parse(input);
  const today = await institutionToday(db, context.tenantId);
  if (data.day > today) throw new LeaveError("future");
  await db.transaction(async (tx) => {
    const own = await myStaffRecord(tx, context);
    const self = !data.staffId || data.staffId === own?.id;
    let target: { id: string; homeBranchId: string } | null;
    if (self && !can(context, "staff_attendance.mark")) {
      assertCan(context, "leave.request");
      if (!own) throw new LeaveError("no_staff");
      if (data.day !== today) throw new AccessDeniedError();
      target = own;
    } else {
      assertCan(context, "staff_attendance.mark");
      target = self ? own : await staffRecord(tx, context, data.staffId!);
      if (!target || !canAccessBranch(context, target.homeBranchId))
        throw new LeaveError("no_staff");
    }
    const [row] = await tx
      .insert(sa)
      .values({
        tenantId: context.tenantId,
        staffId: target.id,
        branchId: target.homeBranchId,
        day: data.day,
        status: data.status,
        note: data.note ?? null,
        selfMarked: self,
        markedByUserId: context.userId,
      })
      .onConflictDoUpdate({
        target: [sa.tenantId, sa.staffId, sa.day],
        set: {
          status: data.status,
          note: data.note ?? null,
          selfMarked: self,
          markedByUserId: context.userId,
          leaveRequestId: null,
        },
      })
      .returning({ id: sa.id });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "staff_attendance.marked",
      resourceType: "staff",
      resourceId: target.id,
      newValues: { attendanceId: row!.id, day: data.day, status: data.status },
    });
  });
}

export type StaffDay = {
  staffId: string;
  name: string;
  status: StaffAttendanceStatus | null;
  /** Approved leave covering the day, shown when nobody marked it. */
  onLeave: boolean;
  selfMarked: boolean;
  note: string | null;
};

/** Everyone in my branches (home branch) for one day: their mark, or leave when approved and unmarked. */
export async function staffAttendanceRegister(
  db: Database,
  context: AccessContext,
  day: string,
): Promise<StaffDay[]> {
  assertCan(context, "staff_attendance.mark");
  const d = isoDate.parse(day);
  const rows = await db
    .select({
      staffId: st.id,
      name: st.fullName,
      status: sa.status,
      selfMarked: sa.selfMarked,
      note: sa.note,
      onLeave: sql<boolean>`exists (select 1 from ${lr} where ${lr.tenantId} = ${st.tenantId} and ${lr.staffId} = ${st.id}
        and ${lr.status} = 'approved' and ${lr.startsOn} <= ${d}::date and ${lr.endsOn} >= ${d}::date)`,
    })
    .from(st)
    .leftJoin(
      sa,
      and(eq(sa.tenantId, st.tenantId), eq(sa.staffId, st.id), eq(sa.day, d)),
    )
    .where(
      and(
        eq(st.tenantId, context.tenantId),
        isNull(st.archivedAt),
        ne(st.employmentStatus, "left"),
        branchVisibility(context, st.homeBranchId),
      ),
    )
    .orderBy(asc(st.fullName));
  return rows.map((r) => ({
    staffId: r.staffId,
    name: r.name,
    status: (r.status as StaffAttendanceStatus | null) ?? null,
    onLeave: Boolean(r.onLeave),
    selfMarked: r.selfMarked ?? false,
    note: r.note ?? null,
  }));
}

/** My own attendance for today, if marked. */
export async function myAttendanceToday(
  db: Database,
  context: AccessContext,
): Promise<{ day: string; status: StaffAttendanceStatus | null } | null> {
  const own = await myStaffRecord(db, context);
  if (!own) return null;
  const today = await institutionToday(db, context.tenantId);
  const [row] = await db
    .select({ status: sa.status })
    .from(sa)
    .where(
      and(
        eq(sa.tenantId, context.tenantId),
        eq(sa.staffId, own.id),
        eq(sa.day, today),
      ),
    );
  return {
    day: today,
    status: (row?.status as StaffAttendanceStatus | undefined) ?? null,
  };
}
