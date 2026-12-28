import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { tenantMemberships } from "./access";
import { users } from "./identity";
import { tenantIdColumn } from "./tenancy";

/**
 * Student identity, guardian identity and the verified link between them (README §7.2-7.4, §14.2, §31.4,
 * §33.3, ADR-0009).
 *
 *  - A student is a PERSON record. It holds no program, branch, class, fee or attendance data: those belong to
 *    an enrollment (Phase 11). One person, many enrollments.
 *  - A guardian is a person who may act for one or more students. A guardian row is NOT a user account; a later
 *    phase (19) links one to a login.
 *  - A student_guardians row says "this guardian may act for this student". It grants parent access only when it
 *    is VERIFIED and NOT REVOKED. A phone number is never a key: it is not unique, and sharing one never links or
 *    merges anyone.
 *
 * Minimum child data: a name, and optionally a date of birth and a gender (Phase 104, ADR-0104).
 */
export const GUARDIAN_RELATIONSHIPS = [
  "mother",
  "father",
  "grandparent",
  "other_relative",
  "legal_guardian",
] as const;
export type GuardianRelationship = (typeof GUARDIAN_RELATIONSHIPS)[number];

export const VERIFICATION_STATUSES = ["unverified", "verified"] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

/** How staff satisfied themselves of the relationship. The proof itself is not stored (no uploads yet). */
export const VERIFICATION_METHODS = [
  "in_person",
  "document_checked",
  "other",
] as const;
export type VerificationMethod = (typeof VERIFICATION_METHODS)[number];

/** `active` and `revoked` describe whether the link may be used at all. Revoked grants nothing. */
export const ACCESS_STATUSES = ["active", "revoked"] as const;
export type AccessStatus = (typeof ACCESS_STATUSES)[number];

/** What a verified guardian may see about the student in the parent portal (Phase 19 reads this). */
export const GUARDIAN_ACCESS_AREAS = [
  "attendance",
  "fees",
  "results",
  "homework",
  "notices",
] as const;
export type GuardianAccessArea = (typeof GUARDIAN_ACCESS_AREAS)[number];

/** As the institute records it. Optional (Phase 104, ADR-0104). */
export const GENDERS = ["female", "male", "other"] as const;
export type Gender = (typeof GENDERS)[number];

const sqlList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(", "));

export const students = pgTable(
  "students",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    fullName: text("full_name").notNull(),
    /** Optional. Not an identity key: two children can share a date of birth and a name. */
    dateOfBirth: date("date_of_birth", { mode: "string" }),
    /** NULL means not recorded. */
    gender: text("gender").$type<Gender>(),
    /**
     * The institute's own number for this person (Phase 11, ADR-0010). NULL until the first enrollment is
     * activated; then issued once and never changed. One number per student identity, shared by every
     * enrollment. Unique within an institute.
     */
    admissionNumber: text("admission_number"),
    /**
     * The student's own sign-in (Phase 47, ADR-0055): a membership of this institute with only the `student` role.
     * NULL until the institute invites the student. Like a guardian's, it is the only way the student portal knows
     * who a signed-in person is.
     */
    membershipId: uuid("membership_id"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("students_tenant_id_id_key").on(t.tenantId, t.id),
    unique("students_tenant_admission_number_key").on(
      t.tenantId,
      t.admissionNumber,
    ),
    unique("students_tenant_membership_key").on(t.tenantId, t.membershipId),
    foreignKey({
      name: "students_membership_fk",
      columns: [t.tenantId, t.membershipId],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.id],
    }),
    check(
      "students_admission_number_valid",
      sql`${t.admissionNumber} IS NULL OR (btrim(${t.admissionNumber}) <> '' AND char_length(${t.admissionNumber}) <= 32)`,
    ),
    index("students_tenant_name_idx").on(t.tenantId, t.fullName),
    check(
      "students_full_name_valid",
      sql`btrim(${t.fullName}) <> '' AND char_length(${t.fullName}) <= 100`,
    ),
    check(
      "students_gender_valid",
      sql`${t.gender} IS NULL OR ${t.gender} IN (${sqlList(GENDERS)})`,
    ),
    check(
      "students_date_of_birth_valid",
      sql`${t.dateOfBirth} IS NULL OR ${t.dateOfBirth} >= DATE '1990-01-01'`,
    ),
  ],
);

export const guardians = pgTable(
  "guardians",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    fullName: text("full_name").notNull(),
    /** A contact number. NOT unique and never used to find, link or merge people (README §7.3, §14.2). */
    phone: text("phone").notNull(),
    /** To reach this person, and to fill in the parent-portal invitation. It gives no access by itself (ADR-0104). */
    email: text("email"),
    /**
     * The guardian's parent-portal account, as a membership of THIS institute (Phase 19A.1, ADR-0024). Null = no
     * portal access. The composite key keeps it inside the institute; one guardian per membership.
     */
    membershipId: uuid("membership_id"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("guardians_tenant_id_id_key").on(t.tenantId, t.id),
    unique("guardians_tenant_membership_key").on(t.tenantId, t.membershipId),
    foreignKey({
      name: "guardians_membership_fk",
      columns: [t.tenantId, t.membershipId],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.id],
    }),
    index("guardians_tenant_name_idx").on(t.tenantId, t.fullName),
    check(
      "guardians_full_name_valid",
      sql`btrim(${t.fullName}) <> '' AND char_length(${t.fullName}) <= 100`,
    ),
    check(
      "guardians_email_valid",
      sql`${t.email} IS NULL OR (${t.email} = lower(${t.email}) AND ${t.email} ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' AND char_length(${t.email}) <= 254)`,
    ),
    check("guardians_phone_valid", sql`${t.phone} ~ '^[0-9+()\\-\\s]{7,20}$'`),
  ],
);

export const studentGuardians = pgTable(
  "student_guardians",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    studentId: uuid("student_id").notNull(),
    guardianId: uuid("guardian_id").notNull(),
    relationshipType: text("relationship_type").notNull(),

    verificationStatus: text("verification_status")
      .notNull()
      .default("unverified"),
    verificationMethod: text("verification_method"),
    verifiedByUserId: uuid("verified_by_user_id").references(() => users.id),
    verifiedAt: timestamp("verified_at", {
      withTimezone: true,
      mode: "date",
      precision: 3,
    }),

    accessStatus: text("access_status").notNull().default("active"),
    revokedByUserId: uuid("revoked_by_user_id").references(() => users.id),
    revokedAt: timestamp("revoked_at", {
      withTimezone: true,
      mode: "date",
      precision: 3,
    }),

    /** Contact preferences. Messaging consent is never assumed: it starts off. */
    isPrimaryContact: boolean("is_primary_contact").notNull().default(false),
    mayReceiveMessages: boolean("may_receive_messages")
      .notNull()
      .default(false),
    /**
     * This guardian agreed to the child's name, photo and result in the institute's promotional videos (Phase 92,
     * ADR-0101). Never assumed, separate from messages, and it counts only while the link is verified and active.
     */
    mayAppearInPromos: boolean("may_appear_in_promos").notNull().default(false),
    /** What a verified, active link lets this guardian see. Empty means nothing. */
    permittedAccess: text("permitted_access")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),

    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("student_guardians_tenant_id_id_key").on(t.tenantId, t.id),
    unique("student_guardians_tenant_student_guardian_key").on(
      t.tenantId,
      t.studentId,
      t.guardianId,
    ),
    foreignKey({
      name: "student_guardians_tenant_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "student_guardians_tenant_guardian_fk",
      columns: [t.tenantId, t.guardianId],
      foreignColumns: [guardians.tenantId, guardians.id],
    }),
    index("student_guardians_tenant_guardian_idx").on(t.tenantId, t.guardianId),
    index("student_guardians_tenant_student_idx").on(t.tenantId, t.studentId),
    check(
      "student_guardians_relationship_valid",
      sql`${t.relationshipType} IN (${sqlList(GUARDIAN_RELATIONSHIPS)})`,
    ),
    check(
      "student_guardians_verification_status_valid",
      sql`${t.verificationStatus} IN (${sqlList(VERIFICATION_STATUSES)})`,
    ),
    check(
      "student_guardians_verification_method_valid",
      sql`${t.verificationMethod} IS NULL OR ${t.verificationMethod} IN (${sqlList(VERIFICATION_METHODS)})`,
    ),
    // A verified link records who, when and how. An unverified one records none of it.
    check(
      "student_guardians_verification_complete",
      sql`(${t.verificationStatus} = 'verified'
            AND ${t.verificationMethod} IS NOT NULL
            AND ${t.verifiedByUserId} IS NOT NULL
            AND ${t.verifiedAt} IS NOT NULL)
          OR (${t.verificationStatus} = 'unverified'
            AND ${t.verificationMethod} IS NULL
            AND ${t.verifiedByUserId} IS NULL
            AND ${t.verifiedAt} IS NULL)`,
    ),
    check(
      "student_guardians_access_status_valid",
      sql`${t.accessStatus} IN (${sqlList(ACCESS_STATUSES)})`,
    ),
    // A revoked link records who and when. An active one records neither.
    check(
      "student_guardians_revocation_complete",
      sql`(${t.accessStatus} = 'revoked'
            AND ${t.revokedByUserId} IS NOT NULL
            AND ${t.revokedAt} IS NOT NULL)
          OR (${t.accessStatus} = 'active'
            AND ${t.revokedByUserId} IS NULL
            AND ${t.revokedAt} IS NULL)`,
    ),
    check(
      "student_guardians_permitted_access_valid",
      sql`${t.permittedAccess} <@ ARRAY[${sqlList(GUARDIAN_ACCESS_AREAS)}]::text[]`,
    ),
  ],
);

export type StudentRow = typeof students.$inferSelect;
export type GuardianRow = typeof guardians.$inferSelect;
export type StudentGuardianRow = typeof studentGuardians.$inferSelect;
