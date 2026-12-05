-- Manual down path for 0006_admission_enquiries. NOT run by tooling.
-- Data-loss risk: DELETES EVERY ADMISSION ENQUIRY of EVERY institute (names, phone numbers, messages, status, the
-- consent wording each family saw) and every rate limit counter. Nothing else refers to these tables yet, so no other
-- data is affected. Audit rows about enquiry status changes are kept (audit_logs is append-only) but then point at rows
-- that no longer exist. Export the enquiries first if any real ones exist.
-- After running this, delete the last row from "drizzle"."__drizzle_migrations" so the migrator re-applies it.
DROP TRIGGER IF EXISTS "admission_enquiries_status_only" ON "admission_enquiries";
DROP FUNCTION IF EXISTS "admission_enquiries_only_status_changes"();
DROP TRIGGER IF EXISTS "admission_enquiries_set_updated_at" ON "admission_enquiries";
DROP TABLE IF EXISTS "rate_limit_counters";
DROP TABLE IF EXISTS "admission_enquiries";
DELETE FROM "app_meta" WHERE "key" = 'schema.admission_enquiries_version';
