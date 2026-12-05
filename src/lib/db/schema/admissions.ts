import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  pgTable,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { branches, programs } from "./organisation";
import { tenantIdColumn } from "./tenancy";

/**
 * Admission enquiries (README §7.1, §33.3, ADR-0008). A family sends an enquiry through the public form;
 * authorised staff read and manage it. An enquiry is NOT a student, a guardian or an application: nothing
 * here creates one, and Phases 10-11 decide how an enquiry later leads to them.
 *
 * Personal data is kept to the minimum the institute needs to call back: child's name, guardian's name, a
 * phone number and an optional message. The branch and program are optional interest, chosen from what the
 * public website lists. `consent_notice_text` keeps the exact wording the family agreed to.
 */
export const ENQUIRY_STATUSES = ["new", "contacted", "closed", "spam"] as const;
export type EnquiryStatus = (typeof ENQUIRY_STATUSES)[number];

/** Where an enquiry came from. Only the public form exists today; later phases may add staff entry. */
export const ENQUIRY_SOURCES = ["public_form"] as const;
export type EnquirySource = (typeof ENQUIRY_SOURCES)[number];

export const admissionEnquiries = pgTable(
  "admission_enquiries",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    /** Optional interest. NULL means "no particular branch" and is visible only to staff with all-branch scope. */
    branchId: uuid("branch_id"),
    programId: uuid("program_id"),
    childName: text("child_name").notNull(),
    guardianName: text("guardian_name").notNull(),
    phone: text("phone").notNull(),
    message: text("message"),
    status: text("status").notNull().default("new"),
    source: text("source").notNull().default("public_form"),
    /** The exact consent wording shown to the family when they sent the enquiry. */
    consentNoticeText: text("consent_notice_text").notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("admission_enquiries_tenant_id_id_key").on(t.tenantId, t.id),
    foreignKey({
      name: "admission_enquiries_tenant_branch_fk",
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "admission_enquiries_tenant_program_fk",
      columns: [t.tenantId, t.programId],
      foreignColumns: [programs.tenantId, programs.id],
    }),
    index("admission_enquiries_tenant_status_created_idx").on(
      t.tenantId,
      t.status,
      t.createdAt,
    ),
    check(
      "admission_enquiries_child_name_valid",
      sql`btrim(${t.childName}) <> '' AND char_length(${t.childName}) <= 100`,
    ),
    check(
      "admission_enquiries_guardian_name_valid",
      sql`btrim(${t.guardianName}) <> '' AND char_length(${t.guardianName}) <= 100`,
    ),
    check(
      "admission_enquiries_phone_valid",
      sql`${t.phone} ~ '^[0-9+()\\-\\s]{7,20}$'`,
    ),
    check(
      "admission_enquiries_message_length",
      sql`char_length(${t.message}) <= 1000`,
    ),
    check(
      "admission_enquiries_status_valid",
      sql`${t.status} IN ('new', 'contacted', 'closed', 'spam')`,
    ),
    check(
      "admission_enquiries_source_valid",
      sql`${t.source} IN ('public_form')`,
    ),
    check(
      "admission_enquiries_consent_text_valid",
      sql`btrim(${t.consentNoticeText}) <> '' AND char_length(${t.consentNoticeText}) <= 1000`,
    ),
  ],
);

export type AdmissionEnquiryRow = typeof admissionEnquiries.$inferSelect;
