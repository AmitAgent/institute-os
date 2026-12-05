-- Manual down path for 0007_students_guardians. NOT run by tooling.
-- Data-loss risk: DELETES EVERY STUDENT, GUARDIAN AND STUDENT-GUARDIAN LINK of EVERY institute, including each link's
-- verification and revocation history. Nothing else refers to these tables yet (enrollments arrive in Phase 11), so no other
-- data is affected. Audit rows (student.*, guardian.*, student_guardian.*) are kept because audit_logs is append-only, but they
-- then point at rows that no longer exist. Export the records first if any real ones exist.
-- After running this, delete the last row from "drizzle"."__drizzle_migrations" so the migrator re-applies it.
DROP TRIGGER IF EXISTS "student_guardians_identity_fixed" ON "student_guardians";
DROP FUNCTION IF EXISTS "student_guardians_identity_is_fixed"();
DROP TRIGGER IF EXISTS "student_guardians_set_updated_at" ON "student_guardians";
DROP TRIGGER IF EXISTS "guardians_set_updated_at" ON "guardians";
DROP TRIGGER IF EXISTS "students_set_updated_at" ON "students";
DROP TABLE IF EXISTS "student_guardians";
DROP TABLE IF EXISTS "guardians";
DROP TABLE IF EXISTS "students";
DELETE FROM "app_meta" WHERE "key" = 'schema.students_version';
