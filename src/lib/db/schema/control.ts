import { sql } from "drizzle-orm";
import { check, pgTable, text, unique } from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn, updatedAtColumn } from "../conventions";

/**
 * The control database's registry (Phase 55, ADR-0086): which database holds which institute. Used only when
 * DATABASE_MODE is per_institute, and only in the control database (in an institute's own database it stays empty).
 * Host → slug or domain → database. No personal data.
 */
export const INSTITUTE_DATABASE_STATUSES = [
  "active",
  "suspended",
  "erased",
] as const;

export const instituteDatabases = pgTable(
  "institute_databases",
  {
    id: idColumn(),
    slug: text("slug").notNull(),
    primaryDomain: text("primary_domain"),
    databaseName: text("database_name").notNull(),
    status: text("status").notNull().default("active"),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (t) => [
    unique("institute_databases_slug_key").on(t.slug),
    unique("institute_databases_domain_key").on(t.primaryDomain),
    unique("institute_databases_name_key").on(t.databaseName),
    check(
      "institute_databases_valid",
      sql`${t.status} IN ('active', 'suspended', 'erased')
        AND ${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
        AND ${t.databaseName} ~ '^io_[a-z0-9_]{1,55}$'
        AND (${t.primaryDomain} IS NULL OR ${t.primaryDomain} = lower(${t.primaryDomain}))`,
    ),
  ],
);
