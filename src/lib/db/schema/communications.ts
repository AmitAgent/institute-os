import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  pgTable,
  text,
  time,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { schoolClasses, schoolSections } from "./academics";
import { coachingBatches } from "./coaching";
import { users } from "./identity";
import { branches, programs } from "./organisation";
import { guardians } from "./students";
import { tenantIdColumn } from "./tenancy";

export const NOTICE_STATUSES = ["draft", "published", "expired"] as const;
export type NoticeStatus = (typeof NOTICE_STATUSES)[number];

/** Who a notice is for. Each audience row names exactly one target of its kind (none for `institute`). */
export const NOTICE_AUDIENCE_SCOPES = [
  "institute",
  "branch",
  "program",
  "class",
  "section",
  "batch",
  "guardian",
] as const;
export type NoticeAudienceScope = (typeof NOTICE_AUDIENCE_SCOPES)[number];

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/**
 * An institute notice (Phase 21A.1, ADR-0028, README §14.1). A draft can be edited freely and is never shown to a
 * guardian. Publishing freezes the title, body, start time and audiences (triggers); a published notice is visible
 * from `visible_from` (now, or a scheduled time) until `expires_at` (optional) or until staff expire it. Notices are
 * never deleted.
 */
export const notices = pgTable(
  "notices",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    status: text("status").notNull().default("draft"),
    /** Set on publish: when guardians start seeing it (the publish time, or a scheduled later time). */
    visibleFrom: timestamptz("visible_from"),
    /** Optional end. After it the notice is no longer shown, even while the status still says published. */
    expiresAt: timestamptz("expires_at"),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    publishedByUserId: uuid("published_by_user_id").references(() => users.id),
    publishedAt: timestamptz("published_at"),
    expiredByUserId: uuid("expired_by_user_id").references(() => users.id),
    expiredAt: timestamptz("expired_at"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("notices_tenant_id_id_key").on(t.tenantId, t.id),
    index("notices_tenant_status_idx").on(t.tenantId, t.status),
    check(
      "notices_title_valid",
      sql`btrim(${t.title}) <> '' AND char_length(${t.title}) <= 150`,
    ),
    check(
      "notices_body_valid",
      sql`btrim(${t.body}) <> '' AND char_length(${t.body}) <= 5000`,
    ),
    check(
      "notices_status_valid",
      sql`${t.status} IN ('draft', 'published', 'expired')`,
    ),
    check(
      "notices_published_consistent",
      sql`(${t.status} = 'draft') = (${t.publishedByUserId} IS NULL)
          AND (${t.publishedByUserId} IS NULL) = (${t.publishedAt} IS NULL)
          AND (${t.publishedAt} IS NULL) = (${t.visibleFrom} IS NULL)`,
    ),
    check(
      "notices_expired_consistent",
      sql`(${t.status} = 'expired') = (${t.expiredByUserId} IS NOT NULL)
          AND (${t.expiredByUserId} IS NULL) = (${t.expiredAt} IS NULL)`,
    ),
    check(
      "notices_expiry_after_start",
      sql`${t.expiresAt} IS NULL OR ${t.visibleFrom} IS NULL OR ${t.expiresAt} > ${t.visibleFrom}`,
    ),
  ],
);

/**
 * One audience of a notice. A guardian sees a published notice when ANY of its audiences matches them, worked out
 * on the server from verified links, enrollments, placements and batch assignments (never from anything the browser
 * sends). Composite keys keep every target inside the institute. Audiences change only while the notice is a draft.
 */
export const noticeAudiences = pgTable(
  "notice_audiences",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    noticeId: uuid("notice_id").notNull(),
    scope: text("scope").notNull(),
    branchId: uuid("branch_id"),
    programId: uuid("program_id"),
    classId: uuid("class_id"),
    sectionId: uuid("section_id"),
    batchId: uuid("batch_id"),
    guardianId: uuid("guardian_id"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("notice_audiences_target_key")
      .on(
        t.tenantId,
        t.noticeId,
        t.scope,
        t.branchId,
        t.programId,
        t.classId,
        t.sectionId,
        t.batchId,
        t.guardianId,
      )
      .nullsNotDistinct(),
    index("notice_audiences_notice_idx").on(t.tenantId, t.noticeId),
    foreignKey({
      name: "notice_audiences_notice_fk",
      columns: [t.tenantId, t.noticeId],
      foreignColumns: [notices.tenantId, notices.id],
    }),
    foreignKey({
      name: "notice_audiences_branch_fk",
      columns: [t.tenantId, t.branchId],
      foreignColumns: [branches.tenantId, branches.id],
    }),
    foreignKey({
      name: "notice_audiences_program_fk",
      columns: [t.tenantId, t.programId],
      foreignColumns: [programs.tenantId, programs.id],
    }),
    foreignKey({
      name: "notice_audiences_class_fk",
      columns: [t.tenantId, t.classId],
      foreignColumns: [schoolClasses.tenantId, schoolClasses.id],
    }),
    foreignKey({
      name: "notice_audiences_section_fk",
      columns: [t.tenantId, t.sectionId],
      foreignColumns: [schoolSections.tenantId, schoolSections.id],
    }),
    foreignKey({
      name: "notice_audiences_batch_fk",
      columns: [t.tenantId, t.batchId],
      foreignColumns: [coachingBatches.tenantId, coachingBatches.id],
    }),
    foreignKey({
      name: "notice_audiences_guardian_fk",
      columns: [t.tenantId, t.guardianId],
      foreignColumns: [guardians.tenantId, guardians.id],
    }),
    check(
      "notice_audiences_shape",
      sql`num_nonnulls(${t.branchId}, ${t.programId}, ${t.classId}, ${t.sectionId}, ${t.batchId}, ${t.guardianId})
            = CASE WHEN ${t.scope} = 'institute' THEN 0 ELSE 1 END
          AND (${t.scope} <> 'branch' OR ${t.branchId} IS NOT NULL)
          AND (${t.scope} <> 'program' OR ${t.programId} IS NOT NULL)
          AND (${t.scope} <> 'class' OR ${t.classId} IS NOT NULL)
          AND (${t.scope} <> 'section' OR ${t.sectionId} IS NOT NULL)
          AND (${t.scope} <> 'batch' OR ${t.batchId} IS NOT NULL)
          AND (${t.scope} <> 'guardian' OR ${t.guardianId} IS NOT NULL)`,
    ),
    check(
      "notice_audiences_scope_valid",
      sql`${t.scope} IN ('institute', 'branch', 'program', 'class', 'section', 'batch', 'guardian')`,
    ),
  ],
);

/**
 * How a guardian wants to be contacted (Phase 21B, ADR-0028). STORED ONLY: nothing sends messages yet. Phase 25 must
 * read it (through `getGuardianNotificationPreferences`, which supplies the defaults when there is no row) before
 * every message. Consent is never assumed: every channel starts off. Quiet hours are local times in the institute's
 * zone.
 */
export const guardianNotificationPreferences = pgTable(
  "guardian_notification_preferences",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    guardianId: uuid("guardian_id").notNull(),
    whatsappOptIn: boolean("whatsapp_opt_in").notNull().default(false),
    smsOptIn: boolean("sms_opt_in").notNull().default(false),
    emailOptIn: boolean("email_opt_in").notNull().default(false),
    noticesEnabled: boolean("notices_enabled").notNull().default(true),
    attendanceEnabled: boolean("attendance_enabled").notNull().default(true),
    feesEnabled: boolean("fees_enabled").notNull().default(true),
    quietHoursStart: time("quiet_hours_start").notNull().default("21:00"),
    quietHoursEnd: time("quiet_hours_end").notNull().default("07:00"),
    updatedByUserId: uuid("updated_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("guardian_notification_preferences_guardian_key").on(
      t.tenantId,
      t.guardianId,
    ),
    foreignKey({
      name: "guardian_notification_preferences_guardian_fk",
      columns: [t.tenantId, t.guardianId],
      foreignColumns: [guardians.tenantId, guardians.id],
    }),
    check(
      "guardian_notification_preferences_quiet_hours_valid",
      sql`${t.quietHoursStart} <> ${t.quietHoursEnd}`,
    ),
  ],
);

export type NoticeRow = typeof notices.$inferSelect;
export type NoticeAudienceRow = typeof noticeAudiences.$inferSelect;
export type GuardianNotificationPreferencesRow =
  typeof guardianNotificationPreferences.$inferSelect;
