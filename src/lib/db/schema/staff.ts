import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  pgTable,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import {
  archivedAtColumn,
  createdAtColumn,
  idColumn,
  updatedAtColumn,
} from "../conventions";
import { tenantMemberships } from "./access";
import { branches } from "./organisation";
import { tenantIdColumn } from "./tenancy";

export const EMPLOYMENT_STATUSES = ["active", "on_leave", "left"] as const;
export type EmploymentStatus = (typeof EMPLOYMENT_STATUSES)[number];

/**
 * Staff identity (Phase 14A, README §12.1, ADR-0015). Who the person is, never what they teach: teaching and branch
 * assignments with date ranges are separate tables (Phase 14B.1). The home branch decides which branch-limited
 * colleagues see the record. No payroll, salary, leave, HR documents or emergency contacts (excluded from Phase 14).
 *
 * `membership_id` optionally links the record to a person's sign-in in THIS institute: the composite key makes a link
 * to another institute's membership impossible, and the unique key allows one staff record per membership.
 */
export const staff = pgTable(
  "staff",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    homeBranchId: uuid("home_branch_id").notNull(),
    fullName: text("full_name").notNull(),
    employmentStatus: text("employment_status").notNull().default("active"),
    /** Free text such as "Physics, Mathematics". Not a link to subjects: teaching is an assignment (14B.1). */
    subjectExpertise: text("subject_expertise"),
    joinedOn: date("joined_on", { mode: "string" }),
    leftOn: date("left_on", { mode: "string" }),
    membershipId: uuid("membership_id"),
    archivedAt: archivedAtColumn(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("staff_tenant_id_id_key").on(t.tenantId, t.id),
    unique("staff_tenant_membership_key").on(t.tenantId, t.membershipId),
    index("staff_tenant_name_idx").on(t.tenantId, t.fullName),
    foreignKey({
      name: "staff_home_branch_fk",
      columns: [t.tenantId, t.homeBranchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "staff_membership_fk",
      columns: [t.tenantId, t.membershipId],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.id],
    }),
    check(
      "staff_full_name_valid",
      sql`btrim(${t.fullName}) <> '' AND char_length(${t.fullName}) <= 100`,
    ),
    check(
      "staff_employment_status_valid",
      sql`${t.employmentStatus} IN ('active', 'on_leave', 'left')`,
    ),
    check(
      "staff_subject_expertise_valid",
      sql`${t.subjectExpertise} IS NULL OR (btrim(${t.subjectExpertise}) <> '' AND char_length(${t.subjectExpertise}) <= 200)`,
    ),
    check(
      "staff_dates_order",
      sql`${t.leftOn} IS NULL OR ${t.joinedOn} IS NULL OR ${t.leftOn} >= ${t.joinedOn}`,
    ),
    check(
      "staff_left_on_only_when_left",
      sql`${t.leftOn} IS NULL OR ${t.employmentStatus} = 'left'`,
    ),
  ],
);
