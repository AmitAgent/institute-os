import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./identity";
import { tenantIdColumn } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/**
 * Feature switches per institute (Phase 58, ADR-0063). Every education phase (59 onwards) ships behind one key, off
 * by default: no row means off. Switching a feature off hides its entry points and refuses new writes; records stay.
 * Who changed a switch is the actual member, and every change is also in the audit log.
 */
export const FEATURE_FLAG_KEYS = [
  /** Phase 59: teachers record what they taught each day. */
  "education.lessons",
  /** Phases 59 to 61: AI help (structure a note, draft an activity), within the education AI budget. */
  "education.ai",
  /** Phase 60: concepts, objectives, prerequisites and resource references. */
  "education.concepts",
  /** Phase 60: authorised documents may be processed by AI (the owner's explicit permission). */
  "education.resource_processing",
  /** Phase 61: teacher-reviewed learning activities. */
  "education.activities",
  /** Phase 62: students practise published activities; teachers can type in answers from a printed worksheet. */
  "education.practice",
  /** Phase 63: understanding evidence, teacher observations, checks and insights for teachers (never for families). */
  "education.insights",
  /** Phase 64: interventions (what a teacher did about a concept) with follow-ups that become tasks when overdue. */
  "education.interventions",
  /** Phase 64: the weekly "what was taught and how to help at home" note to guardians and the parent portal card. */
  "education.parent_notes",
  /** Phase 65: the impact validation pilot (evaluations, measurements, feedback forms, the honest report). */
  "education.impact",
  /** Phase 66: teachers may share their own material with other institutes, and copy from the shared library. */
  "education.sharing",
  /** Phase 68: a short card per student inside the attendance register (compact). */
  "attendance.card",
  /** Phase 68: the card also shows the latest teacher observation (detailed). Needs `attendance.card`. */
  "attendance.card_detailed",
  /** Phase 69: homework statuses (students and families mark work handed in) and the student learning history. */
  "students.history",
  /** Phase 70: the evidence-based growth profile. Needs `students.history`. */
  "students.growth",
  /** Phase 71: support paths and teacher-reviewed support suggestions. Needs `education.insights`. */
  "education.support",
  "education.experience",
  /** Phase 73: teacher-confirmed parent updates (progress, milestone) with caps, opt-outs and a review screen. */
  "education.parent_updates",
  /** Phase 74: early-warning indicators from registers and published marks, reviewed by a person. */
  "students.early_warning",
  /** Phase 98: students see their own attendance percent on their home page. */
  "students.own_attendance",
  /** Phase 75: certificates and student ID cards with public verification by code. */
  "students.certificates",
  /** Phase 76: stock of items per branch (movements only) and repair requests. */
  "operations.inventory",
  /** Phase 77: visitor log with retention, authorised pickup people and release records at the gate. */
  "operations.gate",
  /** ADR-0089: subject teachers may share class-test marks with parents before approval. */
  "exams.class_test_share",
  /** Phase 92: AI CarryON drafts promotional Shorts of the institute for the owner to approve. */
  "carryon.promo_shorts",
  /** Phase 56: owner and principal accounts must use an authenticator app to sign in. */
  "identity.two_factor_required",
] as const;
export type FeatureFlagKey = (typeof FEATURE_FLAG_KEYS)[number];

export const instituteFeatureFlags = pgTable(
  "institute_feature_flags",
  {
    tenantId: tenantIdColumn(),
    key: text("key").$type<FeatureFlagKey>().notNull(),
    enabled: boolean("enabled").notNull().default(false),
    changedByUserId: uuid("changed_by_user_id")
      .notNull()
      .references(() => users.id),
    changedAt: timestamptz("changed_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({
      name: "institute_feature_flags_pkey",
      columns: [t.tenantId, t.key],
    }),
    check(
      "institute_feature_flags_key_valid",
      sql`${t.key} ~ '^[a-z][a-z_]{1,29}\\.[a-z][a-z_]{1,39}$'`,
    ),
  ],
);

export const HEARTBEAT_KEYS = ["cron.jobs", "worker.render"] as const;
export type HeartbeatKey = (typeof HEARTBEAT_KEYS)[number];

/**
 * When each background process last ran (Phase 58): the cron job runner and the render worker. Not per institute:
 * one row per process, overwritten in place. `detail` holds counts only, never personal data.
 */
export const opsHeartbeats = pgTable(
  "ops_heartbeats",
  {
    key: text("key").$type<HeartbeatKey>().primaryKey(),
    lastSeenAt: timestamptz("last_seen_at").notNull().defaultNow(),
    runs: integer("runs").notNull().default(1),
    detail: jsonb("detail")
      .notNull()
      .default(sql`'{}'::jsonb`),
  },
  (t) => [
    check(
      "ops_heartbeats_key_valid",
      sql`${t.key} IN ('cron.jobs', 'worker.render')`,
    ),
    check(
      "ops_heartbeats_detail_valid",
      sql`jsonb_typeof(${t.detail}) = 'object' AND pg_column_size(${t.detail}) <= 2048`,
    ),
  ],
);

export type InstituteFeatureFlagRow = typeof instituteFeatureFlags.$inferSelect;
