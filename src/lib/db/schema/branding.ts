import { sql } from "drizzle-orm";
import {
  check,
  customType,
  integer,
  pgTable,
  text,
  unique,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn } from "../conventions";
import { tenantIdColumn } from "./tenancy";

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

/**
 * The institute's uploaded logo (Phase 81, ADR-0093): one small PNG or JPEG, in the institute's own database so that it
 * needs no redeploy, no public bucket, and is in every backup. `tenant_branding.logo_path` points to it as
 * `/branding/logo/<sha256>.<png|jpg>`; a new logo has a new address, so browsers may keep each one for ever.
 */
export const instituteLogos = pgTable(
  "institute_logos",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    sha256: text("sha256").notNull(),
    contentType: text("content_type").notNull(),
    bytes: bytea("bytes").notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("institute_logos_tenant_key").on(t.tenantId),
    check(
      "institute_logos_valid",
      sql`${t.sha256} ~ '^[0-9a-f]{64}$' AND ${t.contentType} IN ('image/png', 'image/jpeg')
        AND octet_length(${t.bytes}) BETWEEN 1 AND 204800
        AND ${t.sha256} = encode(sha256(${t.bytes}), 'hex')`,
    ),
  ],
);

export const WEBSITE_PHOTO_LIMIT = 8;
export const WEBSITE_PHOTO_MAX_BYTES = 400 * 1024;

/**
 * Photos of the public website (Phase 82, ADR-0094): JPEG without camera data (place, time), in the institute's own
 * database like the logo. Public on purpose, so the provider adds them only with the institute's word that everyone in
 * them agreed. The first one is the main photo.
 */
export const websitePhotos = pgTable(
  "website_photos",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    sha256: text("sha256").notNull(),
    bytes: bytea("bytes").notNull(),
    /** What the photo shows: read aloud to people who cannot see it, and shown under it. */
    description: text("description").notNull(),
    position: integer("position").notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("website_photos_file_key").on(t.tenantId, t.sha256),
    check(
      "website_photos_valid",
      sql`${t.sha256} ~ '^[0-9a-f]{64}$' AND ${t.sha256} = encode(sha256(${t.bytes}), 'hex')
        AND octet_length(${t.bytes}) BETWEEN 1 AND 409600
        AND btrim(${t.description}) <> '' AND char_length(${t.description}) <= 120`,
    ),
  ],
);

/**
 * The photo on the sign-in page (Phase 93, ADR-0102): at most one, JPEG without camera data. Public like the page it is
 * on, so the provider adds it only with the institute's word that everyone in it agreed.
 */
export const instituteSignInPhotos = pgTable(
  "institute_signin_photos",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    sha256: text("sha256").notNull(),
    bytes: bytea("bytes").notNull(),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("institute_signin_photos_tenant_key").on(t.tenantId),
    check(
      "institute_signin_photos_valid",
      sql`${t.sha256} ~ '^[0-9a-f]{64}$' AND ${t.sha256} = encode(sha256(${t.bytes}), 'hex')
        AND octet_length(${t.bytes}) BETWEEN 1 AND 409600`,
    ),
  ],
);
