-- Manual down path for 0008_admissions_enrollment. NOT run by tooling.
-- Data-loss risk: DELETES EVERY APPLICATION, DOCUMENT CHECKLIST, ENROLLMENT AND ENROLLMENT HISTORY ROW of EVERY institute, every
-- institute's admission-number counter, and every ADMISSION NUMBER already issued to a student (the column is dropped). Students
-- themselves, guardians and links are kept. Audit rows (admission_application.*, enrollment.*) are kept because audit_logs is
-- append-only, but they then point at rows that no longer exist. The approval setting on tenant_settings is dropped too.
-- Export the records first if any real ones exist. After running this, delete the last row from "drizzle"."__drizzle_migrations"
-- so the migrator re-applies it.
DROP TRIGGER IF EXISTS "enrollment_history_no_truncate" ON "enrollment_history";
DROP TRIGGER IF EXISTS "enrollment_history_no_update_delete" ON "enrollment_history";
DROP FUNCTION IF EXISTS "enrollment_history_reject_change"();
DROP TRIGGER IF EXISTS "student_enrollments_identity_fixed" ON "student_enrollments";
DROP FUNCTION IF EXISTS "student_enrollments_identity_is_fixed"();
DROP TRIGGER IF EXISTS "admission_applications_identity_fixed" ON "admission_applications";
DROP FUNCTION IF EXISTS "admission_applications_identity_is_fixed"();
DROP TRIGGER IF EXISTS "students_admission_number_fixed" ON "students";
DROP FUNCTION IF EXISTS "students_admission_number_is_fixed"();
DROP TABLE IF EXISTS "enrollment_history";
DROP TABLE IF EXISTS "student_enrollments";
DROP TABLE IF EXISTS "admission_documents";
DROP TABLE IF EXISTS "admission_applications";
DROP TABLE IF EXISTS "admission_number_counters";
ALTER TABLE "students" DROP CONSTRAINT IF EXISTS "students_admission_number_valid";
ALTER TABLE "students" DROP CONSTRAINT IF EXISTS "students_tenant_admission_number_key";
ALTER TABLE "students" DROP COLUMN IF EXISTS "admission_number";
ALTER TABLE "branch_programs" DROP CONSTRAINT IF EXISTS "branch_programs_tenant_id_id_branch_key";
ALTER TABLE "tenant_settings" DROP COLUMN IF EXISTS "admission_approval_required";
DELETE FROM "app_meta" WHERE "key" = 'schema.enrollment_version';
