import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgTable,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAtColumn, idColumn } from "../conventions";
import { users } from "./identity";
import { tenantIdColumn } from "./tenancy";

export const STORED_FILE_PURPOSES = [
  "homework",
  "resource",
  "task",
  "report_card",
  "expense_bill",
] as const;
export type StoredFilePurpose = (typeof STORED_FILE_PURPOSES)[number];

/**
 * Metadata of a private file in object storage (Phase 23A.1, ADR-0030), reused by later phases. The key always starts
 * with `tenants/<tenant_id>/` (checked here), the type was decided from the file's bytes, and the row never changes.
 * The bytes are reached only through a short-lived signed link issued after a permission check.
 */
export const storedFiles = pgTable(
  "stored_files",
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    storageKey: text("storage_key").notNull(),
    purpose: text("purpose").$type<StoredFilePurpose>().notNull(),
    /** The safe name offered on download (never used in the key). */
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    uploadedByUserId: uuid("uploaded_by_user_id")
      .notNull()
      .references(() => users.id),
    createdAt: createdAtColumn(),
  },
  (t) => [
    unique("stored_files_storage_key_key").on(t.storageKey),
    unique("stored_files_tenant_id_id_key").on(t.tenantId, t.id),
    index("stored_files_tenant_idx").on(t.tenantId, t.createdAt),
    check(
      "stored_files_key_in_tenant",
      sql`${t.storageKey} LIKE 'tenants/' || ${t.tenantId}::text || '/%' AND ${t.storageKey} !~ '\\.\\.'`,
    ),
    check(
      "stored_files_purpose_valid",
      sql`${t.purpose} IN ('homework', 'resource', 'task', 'report_card', 'expense_bill')`,
    ),
    check(
      "stored_files_size_valid",
      sql`${t.sizeBytes} > 0 AND ${t.sizeBytes} <= 10485760`,
    ),
    check(
      "stored_files_name_valid",
      sql`char_length(${t.fileName}) BETWEEN 1 AND 100 AND ${t.fileName} !~ '[/\\\\]'`,
    ),
    check("stored_files_sha256_valid", sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
  ],
);

export type StoredFileRow = typeof storedFiles.$inferSelect;
