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
import { admissionEnquiries } from "./admissions";
import { users } from "./identity";
import { branches } from "./organisation";
import { guardians, students } from "./students";
import { tenantIdColumn } from "./tenancy";

/**
 * Enquiry follow-ups, family requests (complaints, queries, meeting requests) and public announcements (Phase 46,
 * ADR-0053). Activity and message rows are history: never changed or deleted (triggers).
 */
const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

export const ENQUIRY_ACTIVITY_KINDS = [
  "call",
  "whatsapp",
  "visit",
  "note",
] as const;
export type EnquiryActivityKind = (typeof ENQUIRY_ACTIVITY_KINDS)[number];
export const ENQUIRY_OUTCOMES = [
  "reached",
  "no_answer",
  "call_back",
  "interested",
  "not_interested",
  "visited",
] as const;
export type EnquiryOutcome = (typeof ENQUIRY_OUTCOMES)[number];

/** Who follows an enquiry up and by when. One row per enquiry; changes are audited. */
export const enquiryFollowups = pgTable(
  "enquiry_followups",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    enquiryId: uuid("enquiry_id").notNull(),
    assignedMembershipId: uuid("assigned_membership_id"),
    dueOn: date("due_on", { mode: "string" }),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("enquiry_followups_enquiry_key").on(t.tenantId, t.enquiryId),
    index("enquiry_followups_due_idx").on(t.tenantId, t.dueOn),
    foreignKey({
      name: "enquiry_followups_enquiry_fk",
      columns: [t.tenantId, t.enquiryId],
      foreignColumns: [admissionEnquiries.tenantId, admissionEnquiries.id],
    }),
    foreignKey({
      name: "enquiry_followups_member_fk",
      columns: [t.tenantId, t.assignedMembershipId],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.id],
    }),
  ],
);

/** A call, message, visit or note about an enquiry, with its outcome and the next follow-up date. */
export const enquiryActivities = pgTable(
  "enquiry_activities",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    enquiryId: uuid("enquiry_id").notNull(),
    kind: text("kind").$type<EnquiryActivityKind>().notNull(),
    outcome: text("outcome").$type<EnquiryOutcome>(),
    note: text("note"),
    nextFollowUpOn: date("next_follow_up_on", { mode: "string" }),
    byUserId: uuid("by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    index("enquiry_activities_enquiry_idx").on(
      t.tenantId,
      t.enquiryId,
      t.createdAt,
    ),
    foreignKey({
      name: "enquiry_activities_enquiry_fk",
      columns: [t.tenantId, t.enquiryId],
      foreignColumns: [admissionEnquiries.tenantId, admissionEnquiries.id],
    }),
    check(
      "enquiry_activities_values_valid",
      sql`${t.kind} IN ('call', 'whatsapp', 'visit', 'note')
        AND (${t.outcome} IS NULL OR ${t.outcome} IN ('reached', 'no_answer', 'call_back', 'interested', 'not_interested', 'visited'))
        AND (${t.note} IS NULL OR char_length(${t.note}) BETWEEN 1 AND 1000)
        AND (${t.outcome} IS NOT NULL OR ${t.note} IS NOT NULL)`,
    ),
  ],
);

export const FAMILY_REQUEST_KINDS = ["complaint", "query", "meeting"] as const;
export type FamilyRequestKind = (typeof FAMILY_REQUEST_KINDS)[number];
export const FAMILY_REQUEST_CATEGORIES = [
  "academics",
  "fees",
  "transport",
  "staff",
  "facilities",
  "other",
] as const;
export type FamilyRequestCategory = (typeof FAMILY_REQUEST_CATEGORIES)[number];
export const FAMILY_REQUEST_PRIORITIES = [
  "low",
  "normal",
  "high",
  "urgent",
] as const;
export type FamilyRequestPriority = (typeof FAMILY_REQUEST_PRIORITIES)[number];
export const FAMILY_REQUEST_STATUSES = [
  "open",
  "in_progress",
  "resolved",
  "closed",
] as const;
export type FamilyRequestStatus = (typeof FAMILY_REQUEST_STATUSES)[number];

/**
 * A complaint, query or meeting request from a family (Phase 46). Raised by the guardian in the portal or by staff
 * for them. `due_at` comes from the priority; past it, an unresolved request is escalated to the owner. The branch is
 * the child's (or none: only all-branch staff see it).
 */
export const familyRequests = pgTable(
  "family_requests",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    guardianId: uuid("guardian_id").notNull(),
    studentId: uuid("student_id"),
    branchId: uuid("branch_id"),
    kind: text("kind").$type<FamilyRequestKind>().notNull(),
    category: text("category").$type<FamilyRequestCategory>().notNull(),
    priority: text("priority")
      .$type<FamilyRequestPriority>()
      .notNull()
      .default("normal"),
    status: text("status")
      .$type<FamilyRequestStatus>()
      .notNull()
      .default("open"),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    fromPortal: boolean("from_portal").notNull(),
    assignedMembershipId: uuid("assigned_membership_id"),
    dueAt: timestamptz("due_at").notNull(),
    resolution: text("resolution"),
    resolvedAt: timestamptz("resolved_at"),
    resolvedByUserId: uuid("resolved_by_user_id").references(() => users.id),
    raisedByUserId: uuid("raised_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("family_requests_tenant_id_id_key").on(t.tenantId, t.id),
    index("family_requests_guardian_idx").on(
      t.tenantId,
      t.guardianId,
      t.createdAt,
    ),
    index("family_requests_status_idx").on(t.tenantId, t.status, t.dueAt),
    foreignKey({
      name: "family_requests_guardian_fk",
      columns: [t.tenantId, t.guardianId],
      foreignColumns: [guardians.tenantId, guardians.id],
    }),
    foreignKey({
      name: "family_requests_student_fk",
      columns: [t.tenantId, t.studentId],
      foreignColumns: [students.tenantId, students.id],
    }),
    foreignKey({
      name: "family_requests_branch_fk",
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "family_requests_member_fk",
      columns: [t.tenantId, t.assignedMembershipId],
      foreignColumns: [tenantMemberships.tenantId, tenantMemberships.id],
    }),
    check(
      "family_requests_values_valid",
      sql`${t.kind} IN ('complaint', 'query', 'meeting')
        AND ${t.category} IN ('academics', 'fees', 'transport', 'staff', 'facilities', 'other')
        AND ${t.priority} IN ('low', 'normal', 'high', 'urgent')
        AND ${t.status} IN ('open', 'in_progress', 'resolved', 'closed')
        AND char_length(btrim(${t.subject})) BETWEEN 3 AND 150
        AND char_length(btrim(${t.body})) BETWEEN 3 AND 3000
        AND (${t.status} IN ('resolved', 'closed')) = (${t.resolvedAt} IS NOT NULL)
        AND ((${t.resolvedAt} IS NULL) = (${t.resolvedByUserId} IS NULL))
        AND ((${t.resolvedAt} IS NULL) = (${t.resolution} IS NULL))
        AND (${t.resolution} IS NULL OR char_length(${t.resolution}) BETWEEN 3 AND 2000)`,
    ),
  ],
);

/** One message in a request's history. `internal` notes are for staff only; a family's message is never internal. */
export const familyRequestMessages = pgTable(
  "family_request_messages",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    requestId: uuid("request_id").notNull(),
    authorUserId: uuid("author_user_id")
      .notNull()
      .references(() => users.id),
    fromFamily: boolean("from_family").notNull(),
    internal: boolean("internal").notNull().default(false),
    body: text("body").notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    index("family_request_messages_request_idx").on(
      t.tenantId,
      t.requestId,
      t.createdAt,
    ),
    foreignKey({
      name: "family_request_messages_request_fk",
      columns: [t.tenantId, t.requestId],
      foreignColumns: [familyRequests.tenantId, familyRequests.id],
    }),
    check(
      "family_request_messages_values_valid",
      sql`char_length(btrim(${t.body})) BETWEEN 1 AND 3000 AND NOT (${t.fromFamily} AND ${t.internal})`,
    ),
  ],
);

export const ANNOUNCEMENT_STATUSES = [
  "draft",
  "published",
  "archived",
] as const;
export type AnnouncementStatus = (typeof ANNOUNCEMENT_STATUSES)[number];

/**
 * An announcement on the public website (Phase 46), managed with `public_site.manage`. Shown on `/` and
 * `/announcements` while published and not expired. Publishing refuses text naming an enrolled student.
 */
export const publicAnnouncements = pgTable(
  "public_announcements",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    status: text("status")
      .$type<AnnouncementStatus>()
      .notNull()
      .default("draft"),
    publishedAt: timestamptz("published_at"),
    publishedByUserId: uuid("published_by_user_id").references(() => users.id),
    expiresOn: date("expires_on", { mode: "string" }),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("public_announcements_tenant_id_id_key").on(t.tenantId, t.id),
    index("public_announcements_status_idx").on(
      t.tenantId,
      t.status,
      t.publishedAt,
    ),
    check(
      "public_announcements_values_valid",
      sql`char_length(btrim(${t.title})) BETWEEN 3 AND 150
        AND char_length(btrim(${t.body})) BETWEEN 3 AND 3000
        AND ${t.status} IN ('draft', 'published', 'archived')
        AND (${t.status} <> 'draft' OR ${t.publishedAt} IS NULL)
        AND (${t.status} <> 'published' OR ${t.publishedAt} IS NOT NULL)
        AND ((${t.publishedAt} IS NULL) = (${t.publishedByUserId} IS NULL))`,
    ),
  ],
);
