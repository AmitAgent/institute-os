import { pgTable, text } from "drizzle-orm/pg-core";
import { createdAtColumn, updatedAtColumn } from "../conventions";

/**
 * Technical key/value table for schema and seed bookkeeping only.
 * NOT tenant-owned. Must never hold business or personal data.
 */
export const appMeta = pgTable("app_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  createdAt: createdAtColumn(),
  updatedAt: updatedAtColumn(),
});

export type AppMetaRow = typeof appMeta.$inferSelect;
