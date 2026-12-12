-- Drops the correction history and puts back the 0030 sheet and marks guards. DATA LOSS: every correction row (old
-- value, new value, reason) is lost, and sheets keep whatever state they reached; export mark_corrections first.
-- Run by hand, then delete the 0031 row from drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS mark_corrections;
DROP FUNCTION IF EXISTS mark_corrections_check();
DROP FUNCTION IF EXISTS mark_corrections_never_changed();
CREATE OR REPLACE FUNCTION mark_sheets_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'a mark sheet starts as a draft'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'mark_sheets_transition_invalid';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM examination_subjects p
      JOIN examinations e ON e.tenant_id = p.tenant_id AND e.id = p.examination_id
      LEFT JOIN school_sections s ON s.tenant_id = p.tenant_id AND s.id = NEW.section_id
      WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.examination_subject_id
        AND ((NEW.section_id IS NOT NULL AND e.kind = 'school' AND s.class_id = e.class_id
              AND s.academic_year_id = e.academic_year_id)
          OR (NEW.batch_id IS NOT NULL AND e.kind = 'coaching' AND e.batch_id = NEW.batch_id))) THEN
      RAISE EXCEPTION 'a mark sheet is for a section of the examination''s class and year, or its batch'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'mark_sheets_group_matches';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.tenant_id, NEW.examination_subject_id, NEW.branch_program_id, NEW.branch_id, NEW.section_id, NEW.batch_id,
      NEW.created_by_user_id)
    IS DISTINCT FROM (OLD.tenant_id, OLD.examination_subject_id, OLD.branch_program_id, OLD.branch_id, OLD.section_id,
      OLD.batch_id, OLD.created_by_user_id) THEN
    RAISE EXCEPTION 'the paper and group of a mark sheet cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'mark_sheets_identity_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE OR REPLACE FUNCTION marks_guard() RETURNS trigger AS $$
DECLARE
  target marks;
  sheet_status text;
  maximum numeric;
BEGIN
  target := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  SELECT s.status INTO sheet_status FROM mark_sheets s
    WHERE s.tenant_id = target.tenant_id AND s.id = target.mark_sheet_id FOR SHARE;
  IF TG_OP = 'UPDATE' AND (NEW.tenant_id, NEW.mark_sheet_id, NEW.examination_subject_id, NEW.enrollment_id,
      NEW.branch_program_id, NEW.branch_id)
    IS DISTINCT FROM (OLD.tenant_id, OLD.mark_sheet_id, OLD.examination_subject_id, OLD.enrollment_id,
      OLD.branch_program_id, OLD.branch_id) THEN
    RAISE EXCEPTION 'a mark cannot move to another sheet or student'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'marks_identity_frozen';
  END IF;
  IF sheet_status <> 'draft' OR (TG_OP <> 'DELETE' AND NEW.correction_id IS NOT NULL) THEN
    RAISE EXCEPTION 'submitted marks change only through a correction'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'marks_locked';
  END IF;
  IF TG_OP <> 'DELETE' AND NOT NEW.absent THEN
    SELECT p.max_marks INTO maximum FROM examination_subjects p
      WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.examination_subject_id;
    IF NEW.marks_obtained > maximum THEN
      RAISE EXCEPTION 'marks cannot be more than the paper''s maximum'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'marks_over_maximum';
    END IF;
  END IF;
  RETURN target;
END;
$$ LANGUAGE plpgsql;
