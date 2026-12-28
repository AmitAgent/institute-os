import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  integer,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  archivedAtColumn,
  createdAtColumn,
  idColumn,
  updatedAtColumn,
} from "../conventions";
import { tenantMemberships } from "./access";
import { schoolSections, subjects } from "./academics";
import { coachingBatches, coachingCourses } from "./coaching";
import { users } from "./identity";
import { branchPrograms, branches } from "./organisation";
import { tenantIdColumn } from "./tenancy";

export const EMPLOYMENT_STATUSES = ["active", "on_leave", "left"] as const;
export type EmploymentStatus = (typeof EMPLOYMENT_STATUSES)[number];

/** Designations (ADR-0108). A fixed list; "other" may carry the institute's own words in `staff_type_other`. */
export const STAFF_TYPES = [
  "teacher",
  "principal",
  "vice_principal",
  "accountant",
  "office_staff",
  "receptionist",
  "librarian",
  "lab_assistant",
  "driver",
  "conductor",
  "security_guard",
  "peon_helper",
  "cook",
  "cleaner",
  "other",
] as const;
export type StaffType = (typeof STAFF_TYPES)[number];

/**
 * Staff identity (Phase 14A, README §12.1, ADR-0015). Who the person is, never what they teach: teaching and branch
 * assignments with date ranges are separate tables (Phase 14B.1). The home branch decides which branch-limited
 * colleagues see the record. No payroll, salary or HR documents. The designation and the emergency contact came later
 * (ADR-0108); the emergency contact is personal data, returned only with the single record.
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
    staffType: text("staff_type").$type<StaffType>(),
    staffTypeOther: text("staff_type_other"),
    emergencyContactName: text("emergency_contact_name"),
    emergencyContactRelation: text("emergency_contact_relation"),
    emergencyContactPhone: text("emergency_contact_phone"),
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
      "staff_type_valid",
      sql`${t.staffType} IS NULL OR ${t.staffType} IN ('teacher', 'principal', 'vice_principal', 'accountant',
        'office_staff', 'receptionist', 'librarian', 'lab_assistant', 'driver', 'conductor', 'security_guard',
        'peon_helper', 'cook', 'cleaner', 'other')`,
    ),
    check(
      "staff_type_other_valid",
      sql`${t.staffTypeOther} IS NULL OR (${t.staffType} IS NOT DISTINCT FROM 'other'
        AND btrim(${t.staffTypeOther}) <> '' AND char_length(${t.staffTypeOther}) <= 60)`,
    ),
    check(
      "staff_emergency_contact_valid",
      sql`(${t.emergencyContactName} IS NULL) = (${t.emergencyContactPhone} IS NULL)
        AND (${t.emergencyContactRelation} IS NULL OR ${t.emergencyContactName} IS NOT NULL)
        AND (${t.emergencyContactName} IS NULL OR (btrim(${t.emergencyContactName}) <> '' AND char_length(${t.emergencyContactName}) <= 100))
        AND (${t.emergencyContactRelation} IS NULL OR (btrim(${t.emergencyContactRelation}) <> '' AND char_length(${t.emergencyContactRelation}) <= 50))
        AND (${t.emergencyContactPhone} IS NULL OR (btrim(${t.emergencyContactPhone}) <> '' AND char_length(${t.emergencyContactPhone}) <= 20))`,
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

export const TEACHER_ASSIGNMENT_KINDS = [
  "class_teacher",
  "subject_teacher",
  "substitute",
] as const;
export type TeacherAssignmentKind = (typeof TEACHER_ASSIGNMENT_KINDS)[number];

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/**
 * Where a staff member works: one branch-program pair for a date range (Phase 14B.1, README §12.1, ADR-0016). A
 * person working in two branches has two rows. `ends_on` is the LAST day (inclusive); NULL means open-ended. Ending a
 * row sets `ends_on`; ended rows are history and the database refuses changes and deletes.
 */
export const staffAssignments = pgTable(
  "staff_assignments",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    staffId: uuid("staff_id").notNull(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    endsOn: date("ends_on", { mode: "string" }),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    endedByUserId: uuid("ended_by_user_id").references(() => users.id),
    endedAt: timestamptz("ended_at"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("staff_assignments_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("staff_assignments_open_key")
      .on(t.tenantId, t.staffId, t.branchProgramId)
      .where(sql`${t.endsOn} IS NULL`),
    index("staff_assignments_staff_idx").on(t.tenantId, t.staffId),
    foreignKey({
      name: "staff_assignments_staff_fk",
      columns: [t.tenantId, t.staffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    foreignKey({
      name: "staff_assignments_pair_fk",
      columns: [t.tenantId, t.branchProgramId, t.branchId],
      foreignColumns: [
        branchPrograms.tenantId,
        branchPrograms.id,
        branchPrograms.branchId,
      ],
    }),
    check(
      "staff_assignments_dates_valid",
      sql`${t.startsOn} >= DATE '2000-01-01' AND (${t.endsOn} IS NULL OR ${t.endsOn} >= ${t.startsOn})`,
    ),
    check(
      "staff_assignments_ended_consistent",
      sql`(${t.endedByUserId} IS NULL) = (${t.endedAt} IS NULL)`,
    ),
  ],
);

export const LEAVE_STATUSES = [
  "requested",
  "approved",
  "rejected",
  "cancelled",
] as const;
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];
export const STAFF_ATTENDANCE_STATUSES = [
  "present",
  "absent",
  "half_day",
  "leave",
] as const;
export type StaffAttendanceStatus = (typeof STAFF_ATTENDANCE_STATUSES)[number];

/**
 * Kinds of leave an institute gives (Phase 44, ADR-0052), with an optional yearly allowance in half days.
 */
export const leaveTypes = pgTable(
  "leave_types",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    name: text("name").notNull(),
    yearlyAllowanceHalves: integer("yearly_allowance_halves"),
    /** Unpaid leave takes a day's share off the salary (ADR-0109). */
    paid: boolean("paid").notNull().default(true),
    archivedAt: archivedAtColumn(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("leave_types_tenant_id_id_key").on(t.tenantId, t.id),
    uniqueIndex("leave_types_name_key").on(t.tenantId, sql`lower(${t.name})`),
    check(
      "leave_types_values_valid",
      sql`char_length(btrim(${t.name})) BETWEEN 1 AND 60
        AND (${t.yearlyAllowanceHalves} IS NULL OR ${t.yearlyAllowanceHalves} BETWEEN 0 AND 730)`,
    ),
  ],
);

/**
 * A staff member's leave (Phase 44). Requested by the person (or for them), decided by someone else with
 * `leave.decide`. Requested and approved leave of one person never overlap (trigger). Dates and reason never change;
 * approved leave can still be cancelled, which ends its substitutes.
 */
export const leaveRequests = pgTable(
  "leave_requests",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    staffId: uuid("staff_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    typeId: uuid("type_id").notNull(),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    endsOn: date("ends_on", { mode: "string" }).notNull(),
    /** One day, half of it. */
    halfDay: boolean("half_day").notNull().default(false),
    /** Length in half days, every calendar day counted. */
    halves: integer("halves").notNull(),
    reason: text("reason").notNull(),
    status: text("status").$type<LeaveStatus>().notNull().default("requested"),
    requestedByUserId: uuid("requested_by_user_id")
      .notNull()
      .references(() => users.id),
    decidedByUserId: uuid("decided_by_user_id").references(() => users.id),
    decidedAt: timestamptz("decided_at"),
    decisionNote: text("decision_note"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("leave_requests_tenant_id_id_key").on(t.tenantId, t.id),
    index("leave_requests_staff_idx").on(t.tenantId, t.staffId, t.startsOn),
    index("leave_requests_status_idx").on(t.tenantId, t.status),
    foreignKey({
      name: "leave_requests_staff_fk",
      columns: [t.tenantId, t.staffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    foreignKey({
      name: "leave_requests_branch_fk",
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "leave_requests_type_fk",
      columns: [t.tenantId, t.typeId],
      foreignColumns: [leaveTypes.tenantId, leaveTypes.id],
    }),
    check(
      "leave_requests_values_valid",
      sql`${t.endsOn} >= ${t.startsOn} AND ${t.startsOn} >= DATE '2000-01-01'
        AND (NOT ${t.halfDay} OR ${t.endsOn} = ${t.startsOn})
        AND ${t.halves} = CASE WHEN ${t.halfDay} THEN 1 ELSE 2 * (${t.endsOn} - ${t.startsOn} + 1) END
        AND ${t.endsOn} - ${t.startsOn} <= 365
        AND char_length(btrim(${t.reason})) BETWEEN 3 AND 500`,
    ),
    check(
      "leave_requests_status_valid",
      sql`${t.status} IN ('requested', 'approved', 'rejected', 'cancelled')
        AND (${t.status} IN ('approved', 'rejected')) <= (${t.decidedByUserId} IS NOT NULL)
        AND ((${t.decidedByUserId} IS NULL) = (${t.decidedAt} IS NULL))
        AND (${t.decisionNote} IS NULL OR char_length(${t.decisionNote}) BETWEEN 1 AND 500)`,
    ),
    check(
      "leave_requests_not_self",
      sql`${t.decidedByUserId} IS NULL OR ${t.decidedByUserId} <> ${t.requestedByUserId}`,
    ),
  ],
);

/**
 * One staff member's attendance for one day (Phase 44): present, absent, half day or leave. Marked by the person or a
 * coordinator (`staff_attendance.mark`); approving leave marks its days as leave. A correction overwrites the day and
 * is audited.
 */
export const staffAttendance = pgTable(
  "staff_attendance",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    staffId: uuid("staff_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    status: text("status").$type<StaffAttendanceStatus>().notNull(),
    note: text("note"),
    selfMarked: boolean("self_marked").notNull().default(false),
    leaveRequestId: uuid("leave_request_id"),
    markedByUserId: uuid("marked_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("staff_attendance_day_key").on(t.tenantId, t.staffId, t.day),
    index("staff_attendance_branch_day_idx").on(t.tenantId, t.branchId, t.day),
    foreignKey({
      name: "staff_attendance_staff_fk",
      columns: [t.tenantId, t.staffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    foreignKey({
      name: "staff_attendance_branch_fk",
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "staff_attendance_leave_fk",
      columns: [t.tenantId, t.leaveRequestId],
      foreignColumns: [leaveRequests.tenantId, leaveRequests.id],
    }),
    check(
      "staff_attendance_values_valid",
      sql`${t.status} IN ('present', 'absent', 'half_day', 'leave')
        AND (${t.note} IS NULL OR char_length(${t.note}) BETWEEN 1 AND 300)
        AND (${t.leaveRequestId} IS NULL OR ${t.status} IN ('leave', 'half_day'))`,
    ),
  ],
);

/**
 * What a staff member teaches, for a date range (Phase 14B.1, README §12.2, ADR-0016). Exactly one group:
 *
 * - `class_teacher`: a school SECTION (which fixes class and academic year), no subject. One open class teacher per
 *   section.
 * - `subject_teacher`: a SECTION or a coaching BATCH, plus a subject of the same branch-program pair.
 *
 * Composite foreign keys prove the section, the batch's course and the subject sit in the row's branch-program pair
 * and branch, and that the batch belongs to the stored course. Ended rows are history: no changes, no deletes.
 */
export const teacherAssignments = pgTable(
  "teacher_assignments",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    staffId: uuid("staff_id").notNull(),
    kind: text("kind").notNull(),
    branchProgramId: uuid("branch_program_id").notNull(),
    branchId: uuid("branch_id").notNull(),
    sectionId: uuid("section_id"),
    batchId: uuid("batch_id"),
    courseId: uuid("course_id"),
    subjectId: uuid("subject_id"),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    endsOn: date("ends_on", { mode: "string" }),
    /** Phase 44: the approved leave a `substitute` row covers. */
    leaveRequestId: uuid("leave_request_id"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    endedByUserId: uuid("ended_by_user_id").references(() => users.id),
    endedAt: timestamptz("ended_at"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("teacher_assignments_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "teacher_assignments_leave_fk",
      columns: [t.tenantId, t.leaveRequestId],
      foreignColumns: [leaveRequests.tenantId, leaveRequests.id],
    }),
    uniqueIndex("teacher_assignments_one_class_teacher_key")
      .on(t.tenantId, t.sectionId)
      .where(sql`${t.kind} = 'class_teacher' AND ${t.endsOn} IS NULL`),
    uniqueIndex("teacher_assignments_open_section_subject_key")
      .on(t.tenantId, t.staffId, t.sectionId, t.subjectId)
      .where(
        sql`${t.kind} = 'subject_teacher' AND ${t.sectionId} IS NOT NULL AND ${t.endsOn} IS NULL`,
      ),
    uniqueIndex("teacher_assignments_open_batch_subject_key")
      .on(t.tenantId, t.staffId, t.batchId, t.subjectId)
      .where(sql`${t.batchId} IS NOT NULL AND ${t.endsOn} IS NULL`),
    index("teacher_assignments_staff_idx").on(t.tenantId, t.staffId),
    index("teacher_assignments_section_idx").on(t.tenantId, t.sectionId),
    index("teacher_assignments_batch_idx").on(t.tenantId, t.batchId),
    foreignKey({
      name: "teacher_assignments_staff_fk",
      columns: [t.tenantId, t.staffId],
      foreignColumns: [staff.tenantId, staff.id],
    }),
    foreignKey({
      name: "teacher_assignments_pair_fk",
      columns: [t.tenantId, t.branchProgramId, t.branchId],
      foreignColumns: [
        branchPrograms.tenantId,
        branchPrograms.id,
        branchPrograms.branchId,
      ],
    }),
    foreignKey({
      name: "teacher_assignments_section_fk",
      columns: [t.tenantId, t.sectionId, t.branchProgramId, t.branchId],
      foreignColumns: [
        schoolSections.tenantId,
        schoolSections.id,
        schoolSections.branchProgramId,
        schoolSections.branchId,
      ],
    }),
    foreignKey({
      name: "teacher_assignments_batch_fk",
      columns: [t.tenantId, t.batchId, t.courseId],
      foreignColumns: [
        coachingBatches.tenantId,
        coachingBatches.id,
        coachingBatches.courseId,
      ],
    }),
    foreignKey({
      name: "teacher_assignments_course_fk",
      columns: [t.tenantId, t.courseId, t.branchProgramId, t.branchId],
      foreignColumns: [
        coachingCourses.tenantId,
        coachingCourses.id,
        coachingCourses.branchProgramId,
        coachingCourses.branchId,
      ],
    }),
    foreignKey({
      name: "teacher_assignments_subject_fk",
      columns: [t.tenantId, t.subjectId, t.branchProgramId],
      foreignColumns: [
        subjects.tenantId,
        subjects.id,
        subjects.branchProgramId,
      ],
    }),
    check(
      "teacher_assignments_kind_valid",
      sql`${t.kind} IN ('class_teacher', 'subject_teacher', 'substitute')`,
    ),
    check(
      "teacher_assignments_one_target",
      sql`(${t.sectionId} IS NULL) <> (${t.batchId} IS NULL) AND (${t.batchId} IS NULL) = (${t.courseId} IS NULL)`,
    ),
    check(
      "teacher_assignments_kind_shape",
      sql`(${t.kind} = 'class_teacher' AND ${t.sectionId} IS NOT NULL AND ${t.subjectId} IS NULL AND ${t.leaveRequestId} IS NULL)
          OR (${t.kind} = 'subject_teacher' AND ${t.subjectId} IS NOT NULL AND ${t.leaveRequestId} IS NULL)
          OR (${t.kind} = 'substitute' AND ${t.leaveRequestId} IS NOT NULL AND ${t.endsOn} IS NOT NULL)`,
    ),
    check(
      "teacher_assignments_dates_valid",
      sql`${t.startsOn} >= DATE '2000-01-01' AND (${t.endsOn} IS NULL OR ${t.endsOn} >= ${t.startsOn})`,
    ),
    check(
      "teacher_assignments_ended_consistent",
      sql`(${t.endedByUserId} IS NULL) = (${t.endedAt} IS NULL)`,
    ),
  ],
);
