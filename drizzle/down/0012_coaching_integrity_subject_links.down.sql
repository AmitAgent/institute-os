-- Deletes all course-to-subject links. Course and batch names go back to case-sensitive uniqueness, which fails
-- if two names differ only by letter case; rename those first.
DROP TRIGGER IF EXISTS coaching_courses_coaching_model ON coaching_courses;
DROP FUNCTION IF EXISTS coaching_courses_require_coaching_model();
DROP TABLE IF EXISTS coaching_course_subjects;
ALTER TABLE coaching_courses DROP CONSTRAINT IF EXISTS coaching_courses_tenant_id_id_pair_key;
ALTER TABLE subjects DROP CONSTRAINT IF EXISTS subjects_tenant_id_id_pair_key;
DROP INDEX IF EXISTS coaching_courses_pair_name_lower_key;
DROP INDEX IF EXISTS coaching_batches_course_name_lower_key;
ALTER TABLE coaching_courses ADD CONSTRAINT coaching_courses_pair_name_key UNIQUE (tenant_id, branch_program_id, name);
ALTER TABLE coaching_batches ADD CONSTRAINT coaching_batches_course_name_key UNIQUE (tenant_id, course_id, name);
