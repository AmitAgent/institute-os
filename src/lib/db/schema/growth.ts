import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";
import { resourceReferences } from "./curriculum";
import { users } from "./identity";
import { tenantIdColumn, tenants } from "./tenancy";

const timestamptz = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date", precision: 3 });

/**
 * Phase 66 (ADR-0071): repeatability and growth. A new institute is set up from a preset (board, classes, sections,
 * subjects, languages, education switches) kept in a configuration table, never in code; the owner follows an
 * onboarding checklist; staff can ask the provider for help; teachers may share their own material with other
 * institutes, without any student, parent or staff data.
 */

/** What a preset sets up; checked by `instituteConfigSchema` in `src/modules/tenancy/presets.ts` before it is stored. */
export type InstitutePresetConfig = {
  defaultLanguage: "en" | "hi";
  languages: ("en" | "hi")[];
  academicYearStartMonth: number;
  programs: {
    code: string;
    name: string;
    academicModel: "school" | "coaching";
    classes: string[];
    sections: string[];
    subjects: string[];
    /** Subjects per class name. A class left out studies all of the program's subjects. */
    classSubjects?: Record<string, string[]>;
  }[];
  /** Education switches turned on at creation. Every switch a listed one needs must be listed too. */
  features: string[];
};

/**
 * Platform configuration, not institute data: one row per preset (for example CBSE school, ICSE school, a state
 * board, competitive coaching). Loaded from `config/institute-presets/*.json` by `npm run institute:presets`; the
 * version goes up whenever the content changes, and an institute records the version it was created from.
 */
export const institutePresets = pgTable(
  "institute_presets",
  {
    key: text("key").primaryKey(),
    name: text("name").notNull(),
    board: text("board").notNull(),
    version: integer("version").notNull().default(1),
    config: jsonb("config").$type<InstitutePresetConfig>().notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check(
      "institute_presets_key_format",
      sql`${t.key} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(${t.key}) BETWEEN 2 AND 40`,
    ),
    check(
      "institute_presets_text_valid",
      sql`btrim(${t.name}) <> '' AND char_length(${t.name}) <= 80 AND btrim(${t.board}) <> '' AND char_length(${t.board}) <= 80`,
    ),
    check("institute_presets_version_valid", sql`${t.version} >= 1`),
  ],
);

export const INSTITUTE_LANGUAGES = ["en", "hi"] as const;

/** How the institute was set up: which preset, which version, its board and languages. One row per institute. */
export const instituteProfiles = pgTable(
  "institute_profiles",
  {
    tenantId: uuid("tenant_id")
      .primaryKey()
      .references(() => tenants.id),
    presetKey: text("preset_key")
      .notNull()
      .references(() => institutePresets.key),
    presetVersion: integer("preset_version").notNull(),
    board: text("board").notNull(),
    languages: text("languages").array().notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    check(
      "institute_profiles_languages_valid",
      sql`cardinality(${t.languages}) BETWEEN 1 AND 2 AND ${t.languages} <@ ARRAY['en', 'hi']::text[]`,
    ),
    check(
      "institute_profiles_board_valid",
      sql`btrim(${t.board}) <> '' AND char_length(${t.board}) <= 80`,
    ),
  ],
);

/** Checklist steps that the system cannot see in its own data, so the owner confirms them with a note. */
export const ONBOARDING_CONFIRM_STEPS = ["backups", "training"] as const;
export type OnboardingConfirmStep = (typeof ONBOARDING_CONFIRM_STEPS)[number];

/** Append-only: the latest row for a step is its state. */
export const onboardingConfirmations = pgTable(
  "onboarding_confirmations",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    step: text("step").$type<OnboardingConfirmStep>().notNull(),
    note: text("note").notNull(),
    confirmedByUserId: uuid("confirmed_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    index("onboarding_confirmations_tenant_step_idx").on(
      t.tenantId,
      t.step,
      t.createdAt,
    ),
    check(
      "onboarding_confirmations_step_valid",
      sql`${t.step} IN ('backups', 'training')`,
    ),
    check(
      "onboarding_confirmations_note_valid",
      sql`btrim(${t.note}) <> '' AND char_length(${t.note}) <= 300`,
    ),
  ],
);

export const SUPPORT_TOPICS = [
  "question",
  "problem",
  "training",
  "data",
  // Layout, colours or logo: shown to the provider on the super admin site (Phase 83).
  "website",
] as const;
export type SupportTopic = (typeof SUPPORT_TOPICS)[number];
export const SUPPORT_STATUSES = ["open", "answered", "closed"] as const;
export type SupportStatus = (typeof SUPPORT_STATUSES)[number];

/**
 * A request for help from the provider, kept with the institute. Staff write it; the provider answers with
 * `npm run support`. The question never changes once sent.
 */
export const supportRequests = pgTable(
  "support_requests",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    topic: text("topic").$type<SupportTopic>().notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    /** The screen it is about, as a path inside /admin, or empty. */
    screen: text("screen").notNull().default(""),
    status: text("status").$type<SupportStatus>().notNull().default("open"),
    response: text("response"),
    respondedAt: timestamptz("responded_at"),
    closedAt: timestamptz("closed_at"),
    raisedByUserId: uuid("raised_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    index("support_requests_tenant_status_idx").on(
      t.tenantId,
      t.status,
      t.createdAt,
    ),
    check(
      "support_requests_topic_valid",
      sql`${t.topic} IN ('question', 'problem', 'training', 'data', 'website')`,
    ),
    check(
      "support_requests_text_valid",
      sql`btrim(${t.subject}) <> '' AND char_length(${t.subject}) <= 120
        AND btrim(${t.body}) <> '' AND char_length(${t.body}) <= 2000
        AND char_length(${t.screen}) <= 200 AND (${t.screen} = '' OR ${t.screen} ~ '^/admin(/[A-Za-z0-9_-]+)*$')`,
    ),
    check(
      "support_requests_status_valid",
      sql`${t.status} IN ('open', 'answered', 'closed')`,
    ),
    check(
      "support_requests_response_valid",
      sql`(${t.response} IS NULL) = (${t.respondedAt} IS NULL)
        AND (${t.response} IS NULL OR (btrim(${t.response}) <> '' AND char_length(${t.response}) <= 2000))
        AND (${t.status} <> 'answered' OR ${t.response} IS NOT NULL)
        AND (${t.status} = 'closed') = (${t.closedAt} IS NOT NULL)`,
    ),
  ],
);

export const SHAREABLE_KINDS = ["worksheet", "video", "teacher_note"] as const;
export type ShareableKind = (typeof SHAREABLE_KINDS)[number];
export const SHAREABLE_USES = ["teacher_authored", "open_licence"] as const;
export type ShareableUse = (typeof SHAREABLE_USES)[number];

/**
 * The shared library, across institutes: a copy of a teacher's own published material (title, board, subject name,
 * text, link), carrying its `authorised_use`. No file, no learning item, no name of the teacher or the institute is
 * copied; the source columns are kept only so the teacher can withdraw it and are never shown. Never changed after
 * sharing, except withdrawing it once (database trigger).
 */
export const sharedResources = pgTable(
  "shared_resources",
  {
    id: idColumn(),
    sourceTenantId: uuid("source_tenant_id")
      .notNull()
      .references(() => tenants.id),
    sourceReferenceId: uuid("source_reference_id").notNull(),
    kind: text("kind").$type<ShareableKind>().notNull(),
    title: text("title").notNull(),
    board: text("board").notNull().default(""),
    subjectName: text("subject_name").notNull().default(""),
    excerpt: text("excerpt").notNull().default(""),
    url: text("url"),
    authorisedUse: text("authorised_use").$type<ShareableUse>().notNull(),
    sharedByUserId: uuid("shared_by_user_id")
      .notNull()
      .references(() => users.id),
    withdrawn: boolean("withdrawn").notNull().default(false),
    withdrawnAt: timestamptz("withdrawn_at"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    foreignKey({
      name: "shared_resources_source_fk",
      columns: [t.sourceTenantId, t.sourceReferenceId],
      foreignColumns: [resourceReferences.tenantId, resourceReferences.id],
    }),
    uniqueIndex("shared_resources_live_key")
      .on(t.sourceTenantId, t.sourceReferenceId)
      .where(sql`NOT ${t.withdrawn}`),
    index("shared_resources_live_idx")
      .on(t.board, t.subjectName)
      .where(sql`NOT ${t.withdrawn}`),
    check(
      "shared_resources_kind_valid",
      sql`${t.kind} IN ('worksheet', 'video', 'teacher_note')`,
    ),
    check(
      "shared_resources_use_valid",
      sql`${t.authorisedUse} IN ('teacher_authored', 'open_licence')`,
    ),
    check(
      "shared_resources_text_valid",
      sql`btrim(${t.title}) <> '' AND char_length(${t.title}) <= 200 AND char_length(${t.board}) <= 80
        AND char_length(${t.subjectName}) <= 80 AND char_length(${t.excerpt}) <= 4000
        AND (${t.url} IS NULL OR (char_length(${t.url}) <= 500 AND ${t.url} ~ '^https://'))
        AND (${t.excerpt} <> '' OR ${t.url} IS NOT NULL)`,
    ),
    check(
      "shared_resources_withdrawn_valid",
      sql`${t.withdrawn} = (${t.withdrawnAt} IS NOT NULL)`,
    ),
  ],
);
