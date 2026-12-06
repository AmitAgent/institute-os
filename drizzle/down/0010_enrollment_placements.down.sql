-- Manual down path for 0010_enrollment_placements. NOT run by tooling.
-- Data-loss risk: DELETES EVERY PLACEMENT AND PLACEMENT HISTORY of EVERY institute (which class and section each student sat
-- in, and when). Enrollments, classes, sections and years are untouched. Audit rows (enrollment_placement.*) are kept because
-- audit_logs is append-only, but they then point at placements that no longer exist. Anything built later that points at a
-- placement (promotion, attendance by section, report cards) must be removed first or this fails on a foreign key.
-- Export the records first if any real ones exist. After running this, delete the last row from "drizzle"."__drizzle_migrations"
-- so the migrator re-applies it.
DROP TRIGGER IF EXISTS "enrollment_placements_no_truncate" ON "enrollment_placements";
DROP TABLE IF EXISTS "enrollment_placements";
DROP FUNCTION IF EXISTS "enrollment_placements_check_new"();
DROP FUNCTION IF EXISTS "enrollment_placements_only_end"();
DROP FUNCTION IF EXISTS "enrollment_placements_reject_delete"();
ALTER TABLE "student_enrollments" DROP CONSTRAINT IF EXISTS "student_enrollments_tenant_id_pair_branch_key";
UPDATE "app_meta" SET "value" = '1' WHERE "key" = 'schema.school_academics_version';
