-- Drops mark sheets and marks. DATA LOSS: every mark entered is lost; export the tables first. Run the 0031 down file
-- first if applied. Run by hand, then delete the 0030 row from drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS marks;
DROP TABLE IF EXISTS mark_sheets;
DROP FUNCTION IF EXISTS marks_guard();
DROP FUNCTION IF EXISTS mark_sheets_guard();
DROP FUNCTION IF EXISTS mark_sheets_never_deleted();
-- Put back the 0029 versions of the setup guards (without the "marking has started" checks).
CREATE OR REPLACE FUNCTION examination_subjects_guard() RETURNS trigger AS $$
BEGIN
  IF (NEW.tenant_id, NEW.examination_id, NEW.subject_id, NEW.branch_program_id, NEW.branch_id)
    IS DISTINCT FROM (OLD.tenant_id, OLD.examination_id, OLD.subject_id, OLD.branch_program_id, OLD.branch_id) THEN
    RAISE EXCEPTION 'a paper cannot move to another examination or subject'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'examination_subjects_identity_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE OR REPLACE FUNCTION examinations_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.grade_scale_id IS DISTINCT FROM OLD.grade_scale_id THEN
    PERFORM 1 FROM grade_scales s WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.grade_scale_id FOR SHARE;
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.tenant_id, NEW.kind, NEW.branch_program_id, NEW.branch_id, NEW.academic_year_id,
      NEW.class_id, NEW.course_id, NEW.batch_id)
    IS DISTINCT FROM (OLD.tenant_id, OLD.kind, OLD.branch_program_id, OLD.branch_id, OLD.academic_year_id,
      OLD.class_id, OLD.course_id, OLD.batch_id) THEN
    RAISE EXCEPTION 'the kind, class or batch of an examination cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'examinations_identity_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
