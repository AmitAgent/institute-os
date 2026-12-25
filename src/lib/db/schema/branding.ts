import { sql } from "drizzle-orm";
import { check, customType, pgTable, text, unique } from "drizzle-orm/pg-core";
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
