-- Manual down path for 0009_school_academic_structure. NOT run by tooling.
-- Data-loss risk: DELETES EVERY ACADEMIC YEAR, CLASS, SECTION AND SUBJECT of EVERY institute. Nothing else is touched in
-- this migration, but later work that points at these rows (placements, fee structures, exams; Phase 12B onward) must be
-- removed first or this fails on a foreign key. Audit rows (academic_year.*, school_class.*, school_section.*, subject.*)
-- are kept because audit_logs is append-only, but they then point at rows that no longer exist.
-- Export the records first if any real ones exist. After running this, delete the last row from "drizzle"."__drizzle_migrations"
-- so the migrator re-applies it.
DROP TABLE IF EXISTS "school_sections";
DROP TABLE IF EXISTS "school_classes";
DROP TABLE IF EXISTS "subjects";
DROP TABLE IF EXISTS "academic_years";
DROP FUNCTION IF EXISTS "school_sections_identity_is_fixed"();
DROP FUNCTION IF EXISTS "school_classes_identity_is_fixed"();
DROP FUNCTION IF EXISTS "school_classes_require_school_program"();
DROP FUNCTION IF EXISTS "subjects_identity_is_fixed"();
DROP FUNCTION IF EXISTS "academic_years_identity_is_fixed"();
DELETE FROM "app_meta" WHERE "key" = 'schema.school_academics_version';
