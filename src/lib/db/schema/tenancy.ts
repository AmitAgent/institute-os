import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import {
  archivedAtColumn,
  createdAtColumn,
  idColumn,
  updatedAtColumn,
} from "../conventions";

/**
 * Tenancy foundation (README §4, ADR-0002 "Tenant scope", ADR-0003).
 *
 * `tenants` is the root of the tenant tree and is the ONLY tenant-related table without a
 * `tenant_id` column. Every other tenant-owned table in the system follows the pattern shown by
 * `tenant_settings` and `tenant_branding` below:
 *
 *   1. `tenant_id uuid NOT NULL REFERENCES tenants(id)`          -> tenantIdColumn()
 *   2. `UNIQUE (tenant_id, id)`                                  -> lets children use composite FKs
 *   3. child tables reference parents with a composite FK        -> FOREIGN KEY (tenant_id, parent_id)
 *      REFERENCES parent (tenant_id, id), so a row can never point at another tenant's parent.
 */

export const TENANT_STATUSES = ["active", "suspended"] as const;
export type TenantStatus = (typeof TENANT_STATUSES)[number];

export const SUPPORTED_LANGUAGES = ["en", "hi"] as const;
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

export const tenants = pgTable(
  "tenants",
  {
    id: idColumn(),
    /** URL-safe, immutable-by-convention identifier. Used for dev resolution and support. */
    slug: text("slug").notNull(),
    /** Official institute name. Branding may add a brand headline, never replaces this. */
    name: text("name").notNull(),
    status: text("status").notNull().default("active"),
    /**
     * Production host that serves this tenant, stored lowercase without port and without a
     * leading "www." (the resolver strips "www." from the request host before lookup).
     * NULL until a domain is attached.
     */
    primaryDomain: text("primary_domain"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
    archivedAt: archivedAtColumn(),
  },
  (t) => [
    unique("tenants_slug_key").on(t.slug),
    unique("tenants_primary_domain_key").on(t.primaryDomain),
    check(
      "tenants_slug_format",
      sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(${t.slug}) BETWEEN 2 AND 63`,
    ),
    check("tenants_name_not_blank", sql`btrim(${t.name}) <> ''`),
    check("tenants_status_valid", sql`${t.status} IN ('active', 'suspended')`),
    check(
      "tenants_primary_domain_format",
      sql`${t.primaryDomain} IS NULL OR (
        ${t.primaryDomain} = lower(${t.primaryDomain})
        AND ${t.primaryDomain} !~ '^www[.]'
        AND ${t.primaryDomain} ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?([.][a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
      )`,
    ),
  ],
);

/** The column every tenant-owned table must declare. */
export const tenantIdColumn = () =>
  uuid("tenant_id")
    .notNull()
    .references(() => tenants.id);

/** Institute configuration (README §4.1, §4.4). One row per tenant. No billing fields (README §40.4). */
export const tenantSettings = pgTable(
  "tenant_settings",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    defaultLanguage: text("default_language").notNull().default("en"),
    timezone: text("timezone").notNull().default("Asia/Kolkata"),
    currencyCode: text("currency_code").notNull().default("INR"),
    contactPhone: text("contact_phone"),
    contactEmail: text("contact_email"),
    addressLine: text("address_line"),
    city: text("city"),
    state: text("state"),
    postalCode: text("postal_code"),
    countryCode: text("country_code").notNull().default("IN"),
    /** Public website copy (Phase 08, ADR-0007). Shown to anyone, so write only what may be published. */
    publicIntro: text("public_intro"),
    publicAbout: text("public_about"),
    /**
     * The owner has approved showing the institute's phone, email and address on the public website.
     * Fails closed: false until someone approves it.
     */
    publicContactApproved: boolean("public_contact_approved")
      .notNull()
      .default(false),
    /**
     * Admission policy (Phase 11, ADR-0010). True: an application must be approved by someone holding
     * `admissions.approve` before it can be activated. False: submitting an application approves it. Fails closed.
     */
    admissionApprovalRequired: boolean("admission_approval_required")
      .notNull()
      .default(true),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("tenant_settings_tenant_id_key").on(t.tenantId),
    check(
      "tenant_settings_public_text_length",
      sql`char_length(${t.publicIntro}) <= 300 AND char_length(${t.publicAbout}) <= 4000`,
    ),
    unique("tenant_settings_tenant_id_id_key").on(t.tenantId, t.id),
    check(
      "tenant_settings_language_valid",
      sql`${t.defaultLanguage} IN ('en', 'hi')`,
    ),
    check(
      "tenant_settings_currency_format",
      sql`${t.currencyCode} ~ '^[A-Z]{3}$'`,
    ),
    check(
      "tenant_settings_country_format",
      sql`${t.countryCode} ~ '^[A-Z]{2}$'`,
    ),
  ],
);

/** Public identity: names, logo and colours (README §3.1, §22.3). One row per tenant. */
/** How the public website looks (Phase 82, ADR-0094). The content and its rules are the same in each. */
export const WEBSITE_TEMPLATES = ["school", "coaching", "modern"] as const;
/** How the signed-in screens look (Phase 93, ADR-0102). The values behind each are in `globals.css`. */
export const THEMES = ["modern", "classic"] as const;
export type Theme = (typeof THEMES)[number];
export const WELCOME_LINE_MAX = 160;

export type WebsiteTemplate = (typeof WEBSITE_TEMPLATES)[number];

export const tenantBranding = pgTable(
  "tenant_branding",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    /** Optional brand headline shown beside the official name (e.g. a batch or programme brand). */
    brandName: text("brand_name"),
    shortName: text("short_name"),
    tagline: text("tagline"),
    /**
     * Site-relative path under /public, e.g. /tenants/<slug>/logo.png. Never an external URL:
     * must not start with "//" (protocol-relative) and must not contain "..".
     */
    logoPath: text("logo_path"),
    primaryColor: text("primary_color").notNull().default("#1e3a8a"),
    accentColor: text("accent_color").notNull().default("#b45309"),
    websiteTemplate: text("website_template")
      .$type<WebsiteTemplate>()
      .notNull()
      .default("school"),
    theme: text("theme").$type<Theme>().notNull().default("modern"),
    /** One line on the sign-in page. */
    welcomeLine: text("welcome_line"),
    /** `/branding/sign-in/<sha256>.jpg` of the row in `institute_signin_photos`, or null. */
    signInPhotoPath: text("signin_photo_path"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("tenant_branding_tenant_id_key").on(t.tenantId),
    unique("tenant_branding_tenant_id_id_key").on(t.tenantId, t.id),
    check(
      "tenant_branding_primary_color_hex",
      sql`${t.primaryColor} ~ '^#[0-9a-fA-F]{6}$'`,
    ),
    check(
      "tenant_branding_accent_color_hex",
      sql`${t.accentColor} ~ '^#[0-9a-fA-F]{6}$'`,
    ),
    check(
      "tenant_branding_website_template_valid",
      sql`${t.websiteTemplate} IN ('school', 'coaching', 'modern')`,
    ),
    check(
      "tenant_branding_theme_valid",
      sql`${t.theme} IN ('modern', 'classic')`,
    ),
    check(
      "tenant_branding_welcome_line_valid",
      sql`${t.welcomeLine} IS NULL OR (btrim(${t.welcomeLine}) <> '' AND char_length(${t.welcomeLine}) <= 160)`,
    ),
    check(
      "tenant_branding_signin_photo_valid",
      sql`${t.signInPhotoPath} IS NULL OR ${t.signInPhotoPath} ~ '^/branding/sign-in/[0-9a-f]{64}[.]jpg$'`,
    ),
    check(
      "tenant_branding_logo_path_local",
      sql`${t.logoPath} IS NULL OR (${t.logoPath} ~ '^/[A-Za-z0-9._-][A-Za-z0-9._/-]*$' AND ${t.logoPath} !~ '[.][.]')`,
    ),
  ],
);

export type TenantRow = typeof tenants.$inferSelect;
export type TenantSettingsRow = typeof tenantSettings.$inferSelect;
export type TenantBrandingRow = typeof tenantBranding.$inferSelect;

/**
 * An institute that is leaving (Phase 56, ADR-0084, `docs/operations/data-ownership.md`): when it asked, when its
 * export was made, and the first day its data may be erased. Deleted with everything else at erasure.
 */
export const instituteDepartures = pgTable(
  "institute_departures",
  {
    tenantId: uuid("tenant_id")
      .primaryKey()
      .references(() => tenants.id),
    requestedOn: date("requested_on", { mode: "string" }).notNull(),
    eraseAfter: date("erase_after", { mode: "string" }).notNull(),
    exportedAt: timestamp("exported_at", {
      withTimezone: true,
      mode: "date",
      precision: 3,
    }),
    exportManifestSha256: text("export_manifest_sha256"),
    note: text("note").notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    check(
      "institute_departures_valid",
      sql`${t.eraseAfter} >= ${t.requestedOn} AND btrim(${t.note}) <> '' AND char_length(${t.note}) <= 500
        AND ((${t.exportedAt} IS NULL) = (${t.exportManifestSha256} IS NULL))
        AND (${t.exportManifestSha256} IS NULL OR ${t.exportManifestSha256} ~ '^[0-9a-f]{64}$')`,
    ),
  ],
);

/**
 * The provider's ledger of erased institutes: proof that erasure happened, with counts only. No personal data and
 * no foreign key, so it outlives the institute.
 */
export const erasedInstitutes = pgTable(
  "erased_institutes",
  {
    id: idColumn(),
    slug: text("slug").notNull(),
    /** The id the institute had; not a reference (it no longer exists). */
    formerTenantId: uuid("former_tenant_id").notNull(),
    erasedAt: timestamp("erased_at", {
      withTimezone: true,
      mode: "date",
      precision: 3,
    }).notNull(),
    tables: integer("tables").notNull(),
    rows: integer("rows").notNull(),
    files: integer("files").notNull(),
    usersRemoved: integer("users_removed").notNull(),
    note: text("note").notNull(),
  },
  (t) => [unique("erased_institutes_tenant_key").on(t.formerTenantId)],
);
