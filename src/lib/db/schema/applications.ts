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
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { admissionEnquiries } from "./admissions";
import { users } from "./identity";
import { branches, branchPrograms } from "./organisation";
import { students } from "./students";
import { tenantIdColumn, tenants } from "./tenancy";

/**
 * Admissions applications, the document checklist, enrollments and enrollment history (README §7.1-7.3, §33.3,
 * ADR-0010).
 *
 *  - An APPLICATION is one family's request for one place. It starts from an enquiry or is entered directly. It is
 *    not a student: a student identity is only created (or matched to an existing one) when the application is
 *    activated, and only after a person has reviewed the possible duplicates.
 *  - An ENROLLMENT is one student in one branch-program pair. One student may hold several, independently: a school
 *    enrollment and a coaching enrollment are separate rows with separate ids, so later phases give each its own
 *    fee ledger and attendance. Nothing here makes a student unique per pair or per institute.
 *  - ENROLLMENT HISTORY is append-only (a trigger rejects update and delete): who moved an enrollment between
 *    statuses, when, and why.
 *
 * Personal data stays minimal: the child's name and optional date of birth, the guardian's name and a phone number.
 */
export const APPLICATION_STATUSES = [
  "in_progress",
  "pending_approval",
  "approved",
  "enrolled",
  "rejected",
  "withdrawn",
] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

/** `pending`: nobody has looked at possible duplicates yet. Activation is refused until this is decided. */
export const DUPLICATE_REVIEW_STATUSES = [
  "pending",
  "confirmed_new",
  "linked_existing",
] as const;
export type DuplicateReviewStatus = (typeof DUPLICATE_REVIEW_STATUSES)[number];

/** The standard checklist. Which are really required is the institute's decision (ADR-0010); `waived` records "not needed". */
export const DOCUMENT_TYPES = [
  "birth_certificate",
  "previous_marksheet",
  "transfer_certificate",
  "passport_photo",
  "address_proof",
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

/** Status only: no file is stored in this phase (there is no object storage yet). */
export const DOCUMENT_STATUSES = [
  "pending",
  "received",
  "verified",
  "waived",
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const ENROLLMENT_STATUSES = [
  "active",
  "withdrawn",
  "completed",
] as const;
export type EnrollmentStatus = (typeof ENROLLMENT_STATUSES)[number];

const sqlList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(", "));

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

export const admissionApplications = pgTable(
  "admission_applications",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    /** The enquiry this came from, if any. One enquiry leads to at most one application. */
    enquiryId: uuid("enquiry_id"),
    applicantName: text("applicant_name").notNull(),
    dateOfBirth: date("date_of_birth", { mode: "string" }),
    guardianName: text("guardian_name").notNull(),
    /** A contact number. Not unique and never used to find or link a student (README §7.3). */
    guardianPhone: text("guardian_phone").notNull(),

    /** Where the person works on this application. Staff limited to some branches see only their branches' applications. */
    branchId: uuid("branch_id"),
    /** The chosen branch-program pair. When set, `branch_id` is that pair's branch (a composite key proves it). */
    branchProgramId: uuid("branch_program_id"),

    status: text("status").notNull().default("in_progress"),
    /** Approval or rejection (or the person who submitted, when the institute does not require approval). */
    decidedByUserId: uuid("decided_by_user_id").references(() => users.id),
    decidedAt: timestamptz("decided_at"),
    /** Why it was rejected or withdrawn. Staff text: the form warns not to put personal details in it. */
    decisionReason: text("decision_reason"),

    duplicateReviewStatus: text("duplicate_review_status")
      .notNull()
      .default("pending"),
    /** The existing student chosen at review, or the student created at activation. */
    studentId: uuid("student_id"),
    duplicateReviewedByUserId: uuid("duplicate_reviewed_by_user_id").references(
      () => users.id,
    ),
    duplicateReviewedAt: timestamptz("duplicate_reviewed_at"),

    createdByUserId: uuid("created_by_user_id").references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("admission_applications_tenant_id_id_key").on(t.tenantId, t.id),
    unique("admission_applications_tenant_enquiry_key").on(
      t.tenantId,
      t.enquiryId,
    ),
    foreignKey({
      name: "admission_applications_tenant_enquiry_fk",
      columns: [t.tenantId, t.enquiryId],
      foreignColumns: [admissionEnquiries.tenantId, admissionEnquiries.id],
    }),
    foreignKey({
      name: "admission_applications_tenant_branch_fk",
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "admission_applications_pair_branch_fk",
      columns: [t.tenantId, t.branchProgramId, t.branchId],
      foreignColumns: [
        branchPrograms.tenantId,
        branchPrograms.id,
        branchPrograms.branchId,
      ],
    }),
    foreignKey({
      name: "admission_applications_tenant_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    index("admission_applications_tenant_status_created_idx").on(
      t.tenantId,
      t.status,
      t.createdAt,
    ),
    index("admission_applications_tenant_branch_idx").on(
      t.tenantId,
      t.branchId,
    ),
    check(
      "admission_applications_applicant_name_valid",
      sql`btrim(${t.applicantName}) <> '' AND char_length(${t.applicantName}) <= 100`,
    ),
    check(
      "admission_applications_guardian_name_valid",
      sql`btrim(${t.guardianName}) <> '' AND char_length(${t.guardianName}) <= 100`,
    ),
    check(
      "admission_applications_guardian_phone_valid",
      sql`${t.guardianPhone} ~ '^[0-9+()\\-\\s]{7,20}$'`,
    ),
    check(
      "admission_applications_date_of_birth_valid",
      sql`${t.dateOfBirth} IS NULL OR ${t.dateOfBirth} >= DATE '1990-01-01'`,
    ),
    check(
      "admission_applications_status_valid",
      sql`${t.status} IN (${sqlList(APPLICATION_STATUSES)})`,
    ),
    check(
      "admission_applications_review_status_valid",
      sql`${t.duplicateReviewStatus} IN (${sqlList(DUPLICATE_REVIEW_STATUSES)})`,
    ),
    // A chosen pair always comes with its branch (the composite key above then proves they match).
    check(
      "admission_applications_pair_needs_branch",
      sql`${t.branchProgramId} IS NULL OR ${t.branchId} IS NOT NULL`,
    ),
    // Approval, rejection and enrollment record who and when. Open applications record neither.
    check(
      "admission_applications_decision_complete",
      sql`(${t.status} IN ('in_progress', 'pending_approval')
            AND ${t.decidedByUserId} IS NULL AND ${t.decidedAt} IS NULL)
          OR (${t.status} IN ('approved', 'enrolled', 'rejected')
            AND ${t.decidedByUserId} IS NOT NULL AND ${t.decidedAt} IS NOT NULL)
          OR ${t.status} = 'withdrawn'`,
    ),
    check(
      "admission_applications_reason_when_closed",
      sql`(${t.status} NOT IN ('rejected', 'withdrawn') OR ${t.decisionReason} IS NOT NULL)
          AND (${t.decisionReason} IS NULL OR char_length(${t.decisionReason}) BETWEEN 3 AND 200)`,
    ),
    // Possible duplicates are reviewed by a person, never merged by the system.
    check(
      "admission_applications_review_complete",
      sql`(${t.duplicateReviewStatus} = 'pending'
            AND ${t.studentId} IS NULL
            AND ${t.duplicateReviewedByUserId} IS NULL AND ${t.duplicateReviewedAt} IS NULL)
          OR (${t.duplicateReviewStatus} = 'confirmed_new'
            AND ${t.duplicateReviewedByUserId} IS NOT NULL AND ${t.duplicateReviewedAt} IS NOT NULL)
          OR (${t.duplicateReviewStatus} = 'linked_existing'
            AND ${t.studentId} IS NOT NULL
            AND ${t.duplicateReviewedByUserId} IS NOT NULL AND ${t.duplicateReviewedAt} IS NOT NULL)`,
    ),
    // Beyond the first review step, an application has chosen a pair and had its duplicates reviewed.
    check(
      "admission_applications_ready_when_submitted",
      sql`${t.status} IN ('in_progress', 'rejected', 'withdrawn')
          OR (${t.branchProgramId} IS NOT NULL AND ${t.duplicateReviewStatus} <> 'pending')`,
    ),
  ],
);

export const admissionDocuments = pgTable(
  "admission_documents",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    applicationId: uuid("application_id").notNull(),
    documentType: text("document_type").notNull(),
    status: text("status").notNull().default("pending"),
    verifiedByUserId: uuid("verified_by_user_id").references(() => users.id),
    verifiedAt: timestamptz("verified_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("admission_documents_tenant_application_type_key").on(
      t.tenantId,
      t.applicationId,
      t.documentType,
    ),
    foreignKey({
      name: "admission_documents_tenant_application_fk",
      columns: [t.tenantId, t.applicationId],
      foreignColumns: [
        admissionApplications.tenantId,
        admissionApplications.id,
      ],
    }),
    index("admission_documents_tenant_application_idx").on(
      t.tenantId,
      t.applicationId,
    ),
    check(
      "admission_documents_type_valid",
      sql`${t.documentType} IN (${sqlList(DOCUMENT_TYPES)})`,
    ),
    check(
      "admission_documents_status_valid",
      sql`${t.status} IN (${sqlList(DOCUMENT_STATUSES)})`,
    ),
    // A verified document records who and when. Any other status records neither.
    check(
      "admission_documents_verification_complete",
      sql`(${t.status} = 'verified'
            AND ${t.verifiedByUserId} IS NOT NULL AND ${t.verifiedAt} IS NOT NULL)
          OR (${t.status} <> 'verified'
            AND ${t.verifiedByUserId} IS NULL AND ${t.verifiedAt} IS NULL)`,
    ),
  ],
);

export const studentEnrollments = pgTable(
  "student_enrollments",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    studentId: uuid("student_id").notNull(),
    branchProgramId: uuid("branch_program_id").notNull(),
    /** That pair's branch, kept here so branch scope is a plain column. The composite key proves it matches. */
    branchId: uuid("branch_id").notNull(),
    /** The application this came from. One application leads to at most one enrollment. */
    applicationId: uuid("application_id"),
    status: text("status").notNull().default("active"),
    /**
     * Whether the student's verified guardians see this enrollment in the parent portal (Phase 19A.2, ADR-0025).
     * On by default; staff turn it off for an enrollment parents should not see.
     */
    visibleToGuardians: boolean("visible_to_guardians").notNull().default(true),
    activatedByUserId: uuid("activated_by_user_id")
      .notNull()
      .references(() => users.id),
    activatedAt: timestamptz("activated_at").notNull().defaultNow(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("student_enrollments_tenant_id_id_key").on(t.tenantId, t.id),
    // Lets a school placement (Phase 12B) carry the enrollment id AND its pair and branch, and have the database
    // prove they agree with the class the student is placed in.
    unique("student_enrollments_tenant_id_pair_branch_key").on(
      t.tenantId,
      t.id,
      t.branchProgramId,
      t.branchId,
    ),
    // Deliberately NO unique key on (student, pair): one student may hold several enrollments (README §7.2).
    unique("student_enrollments_tenant_application_key").on(
      t.tenantId,
      t.applicationId,
    ),
    foreignKey({
      name: "student_enrollments_tenant_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "student_enrollments_pair_branch_fk",
      columns: [t.tenantId, t.branchProgramId, t.branchId],
      foreignColumns: [
        branchPrograms.tenantId,
        branchPrograms.id,
        branchPrograms.branchId,
      ],
    }),
    foreignKey({
      name: "student_enrollments_tenant_application_fk",
      columns: [t.tenantId, t.applicationId],
      foreignColumns: [
        admissionApplications.tenantId,
        admissionApplications.id,
      ],
    }),
    index("student_enrollments_tenant_student_idx").on(t.tenantId, t.studentId),
    index("student_enrollments_tenant_branch_status_idx").on(
      t.tenantId,
      t.branchId,
      t.status,
    ),
    check(
      "student_enrollments_status_valid",
      sql`${t.status} IN (${sqlList(ENROLLMENT_STATUSES)})`,
    ),
  ],
);

export const enrollmentHistory = pgTable(
  "enrollment_history",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    enrollmentId: uuid("enrollment_id").notNull(),
    /** NULL for the first row: the enrollment being activated. */
    fromStatus: text("from_status"),
    toStatus: text("to_status").notNull(),
    changedByUserId: uuid("changed_by_user_id")
      .notNull()
      .references(() => users.id),
    /** Staff text: the form warns not to put personal details in it. */
    reason: text("reason"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      name: "enrollment_history_tenant_enrollment_fk",
      columns: [t.tenantId, t.enrollmentId],
      foreignColumns: [studentEnrollments.tenantId, studentEnrollments.id],
    }),
    index("enrollment_history_tenant_enrollment_idx").on(
      t.tenantId,
      t.enrollmentId,
      t.createdAt,
    ),
    check(
      "enrollment_history_status_valid",
      sql`${t.toStatus} IN (${sqlList(ENROLLMENT_STATUSES)})
          AND (${t.fromStatus} IS NULL OR ${t.fromStatus} IN (${sqlList(ENROLLMENT_STATUSES)}))`,
    ),
    check(
      "enrollment_history_reason_length",
      sql`${t.reason} IS NULL OR char_length(${t.reason}) BETWEEN 3 AND 200`,
    ),
  ],
);

/**
 * The last admission number issued to each institute. Taking the next number is one atomic
 * `INSERT ... ON CONFLICT DO UPDATE ... RETURNING`, so two requests at once can never receive the same number.
 */
export const admissionNumberCounters = pgTable(
  "admission_number_counters",
  {
    tenantId: uuid("tenant_id")
      .primaryKey()
      .references(() => tenants.id),
    lastNumber: integer("last_number").notNull().default(0),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check("admission_number_counters_not_negative", sql`${t.lastNumber} >= 0`),
  ],
);

export type AdmissionApplicationRow = typeof admissionApplications.$inferSelect;
export type AdmissionDocumentRow = typeof admissionDocuments.$inferSelect;
export type StudentEnrollmentRow = typeof studentEnrollments.$inferSelect;
export type EnrollmentHistoryRow = typeof enrollmentHistory.$inferSelect;
