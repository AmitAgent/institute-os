import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { users } from "./identity";
import { branches } from "./organisation";
import { staff } from "./staff";
import { guardians, students } from "./students";
import { tenantIdColumn } from "./tenancy";

/**
 * Parent–teacher meetings (Phase 51, ADR-0059): a meeting day in a branch, the teachers sitting that day and their
 * hours, and the families' bookings. Nothing is deleted except a sitting nobody ever booked; the database refuses a
 * second booking of a slot or of the same teacher for the same child (partial unique indexes) and a slot that is not
 * on the sitting's grid (trigger).
 */
const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

export const PTM_DAY_STATUSES = [
  "draft",
  "open",
  "closed",
  "cancelled",
] as const;
export type PtmDayStatus = (typeof PTM_DAY_STATUSES)[number];

/**
 * One meeting day in one branch. `draft`: staff are setting it up; `open`: families book in the portal until the day
 * before; `closed`: no more portal bookings (staff may still book and record outcomes); `cancelled`: final.
 * The date and slot length are fixed once the day leaves draft (trigger).
 */
export const ptmDays = pgTable(
  "ptm_days",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    branchId: uuid("branch_id").notNull(),
    title: text("title").notNull(),
    heldOn: date("held_on", { mode: "string" }).notNull(),
    slotMinutes: integer("slot_minutes").notNull(),
    /** Shown to families: where to come, what to bring. */
    note: text("note"),
    status: text("status").$type<PtmDayStatus>().notNull().default("draft"),
    openedAt: timestamptz("opened_at"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("ptm_days_tenant_id_id_key").on(t.tenantId, t.id),
    index("ptm_days_branch_idx").on(t.tenantId, t.branchId, t.heldOn),
    foreignKey({
      name: "ptm_days_branch_fk",
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    check(
      "ptm_days_values_valid",
      sql`char_length(btrim(${t.title})) BETWEEN 3 AND 120
        AND ${t.slotMinutes} BETWEEN 5 AND 60
        AND (${t.note} IS NULL OR char_length(btrim(${t.note})) BETWEEN 1 AND 500)
        AND ${t.status} IN ('draft', 'open', 'closed', 'cancelled')
        AND (${t.status} = 'draft' OR ${t.status} = 'cancelled' OR ${t.openedAt} IS NOT NULL)`,
    ),
  ],
);

/**
 * A teacher sitting on a meeting day: their hours and room. Families book a slot on the grid
 * `starts_at + k × slot_minutes`. Normally only families of children the teacher teaches may book; `open_to_all`
 * (a principal, a counsellor) lets any family with a child in the branch book.
 */
export const ptmSittings = pgTable(
  "ptm_sittings",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    dayId: uuid("day_id").notNull(),
    staffId: uuid("staff_id").notNull(),
    startsAt: time("starts_at").notNull(),
    endsAt: time("ends_at").notNull(),
    room: text("room"),
    openToAll: boolean("open_to_all").notNull().default(false),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("ptm_sittings_tenant_id_id_key").on(t.tenantId, t.id),
    unique("ptm_sittings_day_staff_key").on(t.tenantId, t.dayId, t.staffId),
    index("ptm_sittings_staff_idx").on(t.tenantId, t.staffId),
    foreignKey({
      name: "ptm_sittings_day_fk",
      columns: [t.tenantId, t.dayId],
      foreignColumns: [ptmDays.tenantId, ptmDays.id],
    }),
    foreignKey({
      name: "ptm_sittings_staff_fk",
      columns: [t.tenantId, t.staffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    check(
      "ptm_sittings_values_valid",
      sql`${t.endsAt} > ${t.startsAt}
        AND (${t.room} IS NULL OR char_length(btrim(${t.room})) BETWEEN 1 AND 60)`,
    ),
  ],
);

export const PTM_BOOKING_STATUSES = [
  "booked",
  "cancelled",
  "attended",
  "no_show",
] as const;
export type PtmBookingStatus = (typeof PTM_BOOKING_STATUSES)[number];

/**
 * One child's meeting with one teacher at one time. `guardian_id` is the parent who booked in the portal (null when
 * staff booked for the family). Any guardian of the child with portal access sees it. The outcome note is for staff
 * only. Who, when and with whom never change; a cancelled booking is final; nothing is deleted (trigger).
 */
export const ptmBookings = pgTable(
  "ptm_bookings",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    sittingId: uuid("sitting_id").notNull(),
    startsAt: time("starts_at").notNull(),
    studentId: uuid("student_id").notNull(),
    guardianId: uuid("guardian_id"),
    status: text("status")
      .$type<PtmBookingStatus>()
      .notNull()
      .default("booked"),
    fromPortal: boolean("from_portal").notNull(),
    bookedByUserId: uuid("booked_by_user_id")
      .notNull()
      .references(() => users.id),
    cancelledAt: timestamptz("cancelled_at"),
    cancelledByUserId: uuid("cancelled_by_user_id").references(() => users.id),
    outcomeNote: text("outcome_note"),
    outcomeAt: timestamptz("outcome_at"),
    outcomeByUserId: uuid("outcome_by_user_id").references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("ptm_bookings_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("ptm_bookings_one_per_slot_key")
      .on(t.tenantId, t.sittingId, t.startsAt)
      .where(sql`${t.status} <> 'cancelled'`),
    uniqueIndex("ptm_bookings_one_per_child_key")
      .on(t.tenantId, t.sittingId, t.studentId)
      .where(sql`${t.status} <> 'cancelled'`),
    index("ptm_bookings_student_idx").on(t.tenantId, t.studentId),
    foreignKey({
      name: "ptm_bookings_sitting_fk",
      columns: [t.tenantId, t.sittingId],
      foreignColumns: [ptmSittings.tenantId, ptmSittings.id],
    }),
    foreignKey({
      name: "ptm_bookings_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "ptm_bookings_guardian_fk",
      columns: [t.tenantId, t.guardianId],
      foreignColumns: [guardians.tenantId, guardians.id],
    }),
    check(
      "ptm_bookings_values_valid",
      sql`${t.status} IN ('booked', 'cancelled', 'attended', 'no_show')
        AND (${t.fromPortal} = (${t.guardianId} IS NOT NULL))
        AND ((${t.status} = 'cancelled') = (${t.cancelledAt} IS NOT NULL))
        AND ((${t.cancelledAt} IS NULL) = (${t.cancelledByUserId} IS NULL))
        AND ((${t.status} IN ('attended', 'no_show')) = (${t.outcomeAt} IS NOT NULL))
        AND ((${t.outcomeAt} IS NULL) = (${t.outcomeByUserId} IS NULL))
        AND (${t.outcomeNote} IS NULL OR (${t.outcomeAt} IS NOT NULL AND char_length(btrim(${t.outcomeNote})) BETWEEN 1 AND 1000))`,
    ),
  ],
);
