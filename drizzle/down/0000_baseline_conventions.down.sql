-- Manual down path for 0000_baseline_conventions. NOT run by tooling.
-- Data-loss risk: drops app_meta (bookkeeping only; no business data exists at this point).
-- After running this, also delete the matching row from "drizzle"."__drizzle_migrations"
-- (or drop the "drizzle" schema) so the migrator will re-apply the migration.
DROP TRIGGER IF EXISTS "app_meta_set_updated_at" ON "app_meta";
DROP TABLE IF EXISTS "app_meta";
DROP FUNCTION IF EXISTS "set_updated_at"();
