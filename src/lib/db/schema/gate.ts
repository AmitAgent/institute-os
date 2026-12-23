import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn } from "../conventions";
import { users } from "./identity";
import { branches } from "./organisation";
import { guardians, students } from "./students";
import { tenantIdColumn, tenants } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });
const list = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v}'`).join(", "));

/**
 * Visitors and student pickup at the gate, Phase 77 (ADR-0082).
 *
 * - The visitor log keeps who came, why and when; personal details are erased after the institute's retention period
 *   (the purpose category and the times stay, so counts survive).
 * - Authorised pickup people per student, added by the office or by a verified guardian, revoked (never deleted).
 * - Every release, and every refused attempt, is a pickup record that never changes.
 */
export const VISIT_PURPOSES = [
  "meeting",
  "admission_enquiry",
  "delivery",
  "repair_work",
  "official",
  "other",
] as const;
export type VisitPurpose = (typeof VISIT_PURPOSES)[number];
export const DEFAULT_VISITOR_RETENTION_DAYS = 180;

export const visitorSettings = pgTable(
  "visitor_settings",
  {
    tenantId: uuid("tenant_id")
      .primaryKey()
      .references(() => tenants.id),
    retentionDays: integer("retention_days")
      .notNull()
      .default(DEFAULT_VISITOR_RETENTION_DAYS),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => users.id),
    updatedAt: createdAtColumn(),
  },
  (t) => [
    check("visitor_settings_valid", sql`${t.retentionDays} BETWEEN 7 AND 730`),
  ],
);

export const visitorEntries = pgTable(
  "visitor_entries",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    branchId: uuid("branch_id").notNull(),
    purpose: text("purpose").$type<VisitPurpose>().notNull(),
    /** Personal details: null once erased. */
    visitorName: text("visitor_name"),
    phone: text("phone"),
    meetingWith: text("meeting_with"),
    note: text("note"),
    passNumber: text("pass_number"),
    enteredAt: timestamptz("entered_at").notNull().defaultNow(),
    leftAt: timestamptz("left_at"),
    erasedAt: timestamptz("erased_at"),
    recordedByUserId: uuid("recorded_by_user_id")
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    unique("visitor_entries_tenant_id_id_key").on(t.tenantId, t.id),
    index("visitor_entries_branch_idx").on(t.tenantId, t.branchId, t.enteredAt),
    foreignKey({
      name: "visitor_entries_branch_fk",
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    check(
      "visitor_entries_valid",
      sql`${t.purpose} IN (${list(VISIT_PURPOSES)})
        AND (${t.leftAt} IS NULL OR ${t.leftAt} >= ${t.enteredAt})
        AND (
          (${t.erasedAt} IS NULL AND ${t.visitorName} IS NOT NULL AND btrim(${t.visitorName}) <> ''
            AND char_length(${t.visitorName}) <= 120
            AND (${t.phone} IS NULL OR char_length(${t.phone}) <= 20)
            AND (${t.meetingWith} IS NULL OR char_length(${t.meetingWith}) <= 120)
            AND (${t.note} IS NULL OR char_length(${t.note}) <= 300)
            AND (${t.passNumber} IS NULL OR char_length(${t.passNumber}) <= 20))
          OR (${t.erasedAt} IS NOT NULL AND ${t.visitorName} IS NULL AND ${t.phone} IS NULL
            AND ${t.meetingWith} IS NULL AND ${t.note} IS NULL AND ${t.passNumber} IS NULL))`,
    ),
  ],
);

export const authorisedPickups = pgTable(
  "authorised_pickups",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    studentId: uuid("student_id").notNull(),
    fullName: text("full_name").notNull(),
    relationship: text("relationship").notNull(),
    phone: text("phone").notNull(),
    validUntil: date("valid_until", { mode: "string" }),
    addedByUserId: uuid("added_by_user_id")
      .notNull()
      .references(() => users.id),
    /** Set when a guardian added this person in the portal. */
    addedByGuardianId: uuid("added_by_guardian_id"),
    revokedAt: timestamptz("revoked_at"),
    revokedByUserId: uuid("revoked_by_user_id").references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("authorised_pickups_tenant_id_id_key").on(t.tenantId, t.id),
    index("authorised_pickups_student_idx").on(t.tenantId, t.studentId),
    foreignKey({
      name: "authorised_pickups_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "authorised_pickups_guardian_fk",
      columns: [t.tenantId, t.addedByGuardianId],
      foreignColumns: [guardians.tenantId, guardians.id],
    }),
    check(
      "authorised_pickups_valid",
      sql`btrim(${t.fullName}) <> '' AND char_length(${t.fullName}) <= 120
        AND btrim(${t.relationship}) <> '' AND char_length(${t.relationship}) <= 60
        AND ${t.phone} ~ '^[0-9]{10}$'
        AND ((${t.revokedAt} IS NULL) = (${t.revokedByUserId} IS NULL))`,
    ),
  ],
);

export const PICKUP_OUTCOMES = ["released", "refused"] as const;
export type PickupOutcome = (typeof PICKUP_OUTCOMES)[number];

export const pickupRecords = pgTable(
  "pickup_records",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    studentId: uuid("student_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    outcome: text("outcome").$type<PickupOutcome>().notNull(),
    authorisedPickupId: uuid("authorised_pickup_id"),
    guardianId: uuid("guardian_id"),
    /** As shown at the gate, kept so history reads the same after a person is revoked. */
    collectorName: text("collector_name").notNull(),
    refusalReason: text("refusal_reason"),
    recordedByUserId: uuid("recorded_by_user_id")
      .notNull()
      .references(() => users.id),
    recordedAt: createdAtColumn(),
  },
  (t) => [
    index("pickup_records_student_idx").on(
      t.tenantId,
      t.studentId,
      t.recordedAt,
    ),
    foreignKey({
      name: "pickup_records_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "pickup_records_branch_fk",
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "pickup_records_person_fk",
      columns: [t.tenantId, t.authorisedPickupId],
      foreignColumns: [authorisedPickups.tenantId, authorisedPickups.id],
    }),
    foreignKey({
      name: "pickup_records_guardian_fk",
      columns: [t.tenantId, t.guardianId],
      foreignColumns: [guardians.tenantId, guardians.id],
    }),
    check(
      "pickup_records_valid",
      sql`${t.outcome} IN (${list(PICKUP_OUTCOMES)})
        AND btrim(${t.collectorName}) <> '' AND char_length(${t.collectorName}) <= 120
        AND NOT (${t.authorisedPickupId} IS NOT NULL AND ${t.guardianId} IS NOT NULL)
        AND (${t.outcome} <> 'released' OR
          ((${t.authorisedPickupId} IS NOT NULL OR ${t.guardianId} IS NOT NULL) AND ${t.refusalReason} IS NULL))
        AND (${t.outcome} <> 'refused' OR
          (${t.refusalReason} IS NOT NULL AND btrim(${t.refusalReason}) <> '' AND char_length(${t.refusalReason}) <= 300))`,
    ),
  ],
);
