import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";

/**
 * The provider's own business records (Phase 84, ADR-0095): who an institute's contact is, what was agreed, which
 * helper supports it and what the helper is paid. Used only in the control database; in an institute's own database
 * these tables stay empty. An institute is named by its slug, because its row may be in another database. Institutes,
 * students and parents can never see any of this: only the super admin module reads it (a test enforces that).
 */
const paise = (name: string) => bigint(name, { mode: "number" });
const day = (name: string) => date(name, { mode: "string" });
const PHONE = sql.raw(`'^[1-9][0-9]{9,14}$'`);

export const PROVIDER_INSTITUTE_KINDS = ["customer", "own", "demo"] as const;
export type ProviderInstituteKind = (typeof PROVIDER_INSTITUTE_KINDS)[number];
export const SETUP_FEE_MIN_PAISE = 300_000;
export const SETUP_FEE_MAX_PAISE = 500_000;

export const providerInstitutes = pgTable(
  "provider_institutes",
  {
    id: idColumn(),
    slug: text("slug").notNull(),
    kind: text("kind").$type<ProviderInstituteKind>().notNull(),
    contactName: text("contact_name"),
    /** Digits with country code, e.g. 919876543210. */
    contactPhone: text("contact_phone"),
    address: text("address"),
    joinedOn: day("joined_on"),
    /** One-time fee: includes setup and the first month. Null: not agreed yet. */
    setupFeePaise: paise("setup_fee_paise"),
    setupPaidOn: day("setup_paid_on"),
    setupReference: text("setup_reference"),
    /** The day staff training was finished: the second half of the helper's joining amount is due from then. */
    trainingDoneOn: day("training_done_on"),
    notes: text("notes"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    uniqueIndex("provider_institutes_slug_key").on(t.slug),
    check(
      "provider_institutes_fee_valid",
      sql`CASE WHEN ${t.kind} = 'customer'
          THEN ${t.setupFeePaise} IS NULL OR ${t.setupFeePaise} BETWEEN 300000 AND 500000
          ELSE ${t.kind} IN ('own', 'demo') AND ${t.setupFeePaise} IS NULL END
        AND (${t.setupPaidOn} IS NULL) = (${t.setupReference} IS NULL)
        AND (${t.setupPaidOn} IS NULL OR ${t.setupFeePaise} IS NOT NULL)`,
    ),
    check(
      "provider_institutes_text_valid",
      sql`(${t.contactPhone} IS NULL OR ${t.contactPhone} ~ ${PHONE})
        AND coalesce(char_length(${t.contactName}), 0) <= 120 AND coalesce(char_length(${t.address}), 0) <= 300
        AND coalesce(char_length(${t.setupReference}), 0) <= 100 AND coalesce(char_length(${t.notes}), 0) <= 2000`,
    ),
  ],
);

export const providerHelpers = pgTable(
  "provider_helpers",
  {
    id: idColumn(),
    /** The short helper ID people use: 1, 2, 3 … */
    number: integer("number").notNull().generatedAlwaysAsIdentity(),
    name: text("name").notNull(),
    phone: text("phone").notNull(),
    language: text("language").notNull(),
    /** The last day with us; null while active. */
    leftOn: day("left_on"),
    /** Share of an institute's one-time fee, in whole percent. */
    joiningPercent: integer("joining_percent").notNull().default(30),
    /** For each month an institute paid for. */
    monthlyPaise: paise("monthly_paise").notNull().default(40_000),
    ratesReviewedOn: day("rates_reviewed_on").notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    uniqueIndex("provider_helpers_number_key").on(t.number),
    check(
      "provider_helpers_valid",
      sql`btrim(${t.name}) <> '' AND char_length(${t.name}) <= 120 AND ${t.phone} ~ ${PHONE}
        AND btrim(${t.language}) <> '' AND char_length(${t.language}) <= 40
        AND ${t.joiningPercent} BETWEEN 0 AND 100 AND ${t.monthlyPaise} BETWEEN 0 AND 200000`,
    ),
  ],
);

const helperId = () =>
  uuid("helper_id")
    .notNull()
    .references(() => providerHelpers.id);

/** Which helper supports an institute, and who did before. A link covers `from_on` up to the day before `until_on`. */
export const providerHelperLinks = pgTable(
  "provider_helper_links",
  {
    id: idColumn(),
    instituteSlug: text("institute_slug").notNull(),
    helperId: helperId(),
    fromOn: day("from_on").notNull(),
    untilOn: day("until_on"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    uniqueIndex("provider_helper_links_current_key")
      .on(t.instituteSlug)
      .where(sql`${t.untilOn} IS NULL`),
    index("provider_helper_links_helper_idx").on(t.helperId),
    check(
      "provider_helper_links_dates_valid",
      sql`${t.untilOn} IS NULL OR ${t.untilOn} >= ${t.fromOn}`,
    ),
  ],
);

export const PROVIDER_SUPPORT_STATUSES = ["open", "waiting", "done"] as const;
export type ProviderSupportStatus = (typeof PROVIDER_SUPPORT_STATUSES)[number];

/** What an institute asked for by phone or in person, who helped, and how long it took. */
export const providerSupportRequests = pgTable(
  "provider_support_requests",
  {
    id: idColumn(),
    instituteSlug: text("institute_slug").notNull(),
    helperId: uuid("helper_id").references(() => providerHelpers.id),
    openedOn: day("opened_on").notNull(),
    problem: text("problem").notNull(),
    technical: boolean("technical").notNull(),
    status: text("status")
      .$type<ProviderSupportStatus>()
      .notNull()
      .default("open"),
    minutesSpent: integer("minutes_spent").notNull().default(0),
    travelKm: integer("travel_km").notNull().default(0),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    index("provider_support_requests_institute_idx").on(t.instituteSlug),
    index("provider_support_requests_helper_idx").on(t.helperId),
    check(
      "provider_support_requests_valid",
      sql`btrim(${t.problem}) <> '' AND char_length(${t.problem}) <= 1000
        AND ${t.status} IN ('open', 'waiting', 'done')
        AND ${t.minutesSpent} BETWEEN 0 AND 100000 AND ${t.travelKm} BETWEEN 0 AND 100000`,
    ),
  ],
);

export const HELPER_PAYMENT_KINDS = [
  "joining_fee",
  "joining_training",
  "monthly",
] as const;
export type HelperPaymentKind = (typeof HELPER_PAYMENT_KINDS)[number];

/** Money paid to a helper. Never edited or deleted (trigger); a mistake is cancelled with a reason. */
export const providerHelperPayments = pgTable(
  "provider_helper_payments",
  {
    id: idColumn(),
    helperId: helperId(),
    instituteSlug: text("institute_slug").notNull(),
    kind: text("kind").$type<HelperPaymentKind>().notNull(),
    /** First day of the month it is for; monthly only. */
    periodStart: day("period_start"),
    amountPaise: paise("amount_paise").notNull(),
    paidOn: day("paid_on").notNull(),
    reference: text("reference").notNull(),
    cancelNote: text("cancel_note"),
    createdAt: createdAtColumn(),
  },
  (t) => [
    uniqueIndex("provider_helper_payments_joining_key")
      .on(t.instituteSlug, t.kind)
      .where(sql`${t.cancelNote} IS NULL AND ${t.periodStart} IS NULL`),
    uniqueIndex("provider_helper_payments_month_key")
      .on(t.instituteSlug, t.periodStart)
      .where(sql`${t.cancelNote} IS NULL AND ${t.periodStart} IS NOT NULL`),
    index("provider_helper_payments_helper_idx").on(t.helperId),
    check(
      "provider_helper_payments_valid",
      sql`${t.kind} IN ('joining_fee', 'joining_training', 'monthly')
        AND (${t.kind} = 'monthly') = (${t.periodStart} IS NOT NULL)
        AND ${t.amountPaise} > 0
        AND btrim(${t.reference}) <> '' AND char_length(${t.reference}) <= 100
        AND (${t.cancelNote} IS NULL OR (btrim(${t.cancelNote}) <> '' AND char_length(${t.cancelNote}) <= 300))`,
    ),
  ],
);

export const INSTITUTE_JOB_STATUSES = [
  "waiting",
  "running",
  "done",
  "failed",
] as const;
export type InstituteJobStatus = (typeof INSTITUTE_JOB_STATUSES)[number];

/** What the job needs besides the institute's name. Checked by `instituteFormSchema`. No password. */
export type InstituteJobInput = {
  presetKey: string;
  domain: string | null;
  branchName: string;
  startYear: number;
  ownerEmail: string;
  ownerName: string;
  freeMonths: number;
  /** Only in requests from before Phase 85. Ignored. */
  helper?: number | null;
  details: {
    kind: ProviderInstituteKind;
    contactName: string | null;
    contactPhone: string | null;
    address: string | null;
    joinedOn: string | null;
    setupFeePaise: number | null;
    notes: string | null;
  };
};

/**
 * An institute asked for on the super admin site (Phase 83, ADR-0096). The site only writes this row; `npm run
 * institute:jobs` on the server makes the institute, because that needs a database administrator the site must not have.
 */
export const providerInstituteJobs = pgTable(
  "provider_institute_jobs",
  {
    id: idColumn(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    input: jsonb("input").$type<InstituteJobInput>().notNull(),
    /** scrypt hash of the owner's first password. Emptied when the institute is ready. */
    ownerPasswordHash: text("owner_password_hash"),
    status: text("status")
      .$type<InstituteJobStatus>()
      .notNull()
      .default("waiting"),
    attempts: integer("attempts").notNull().default(0),
    /** What went wrong, in words for the provider. */
    problem: text("problem"),
    requestedBy: text("requested_by").notNull(),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    uniqueIndex("provider_institute_jobs_slug_key").on(t.slug),
    check(
      "provider_institute_jobs_valid",
      sql`${t.status} IN ('waiting', 'running', 'done', 'failed')
        AND (${t.status} = 'done') = (${t.ownerPasswordHash} IS NULL)
        AND (${t.status} = 'failed') = (${t.problem} IS NOT NULL)
        AND coalesce(char_length(${t.problem}), 0) <= 500`,
    ),
  ],
);

/** A cost the provider types in, such as the server: for one institute, or shared (no slug). */
export const providerCosts = pgTable(
  "provider_costs",
  {
    id: idColumn(),
    paidOn: day("paid_on").notNull(),
    instituteSlug: text("institute_slug"),
    label: text("label").notNull(),
    amountPaise: paise("amount_paise").notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    index("provider_costs_paid_on_idx").on(t.paidOn),
    check(
      "provider_costs_valid",
      sql`btrim(${t.label}) <> '' AND char_length(${t.label}) <= 120 AND ${t.amountPaise} > 0`,
    ),
  ],
);
