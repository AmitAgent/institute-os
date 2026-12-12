CREATE TABLE "mark_corrections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"mark_id" uuid NOT NULL,
	"mark_sheet_id" uuid NOT NULL,
	"previous_absent" boolean NOT NULL,
	"previous_marks" numeric(6, 2),
	"new_absent" boolean NOT NULL,
	"new_marks" numeric(6, 2),
	"sheet_status" text NOT NULL,
	"reason" text NOT NULL,
	"corrected_by_user_id" uuid NOT NULL,
	"corrected_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mark_corrections_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "mark_corrections_values_valid" CHECK ((("mark_corrections"."previous_absent" AND "mark_corrections"."previous_marks" IS NULL) OR (NOT "mark_corrections"."previous_absent" AND "mark_corrections"."previous_marks" IS NOT NULL))
        AND (("mark_corrections"."new_absent" AND "mark_corrections"."new_marks" IS NULL) OR (NOT "mark_corrections"."new_absent" AND "mark_corrections"."new_marks" IS NOT NULL AND "mark_corrections"."new_marks" >= 0))
        AND ("mark_corrections"."previous_absent", "mark_corrections"."previous_marks") IS DISTINCT FROM ("mark_corrections"."new_absent", "mark_corrections"."new_marks")),
	CONSTRAINT "mark_corrections_status_valid" CHECK ("mark_corrections"."sheet_status" IN ('submitted', 'in_review', 'published')),
	CONSTRAINT "mark_corrections_reason_valid" CHECK (btrim("mark_corrections"."reason") <> '' AND char_length(btrim("mark_corrections"."reason")) BETWEEN 3 AND 300)
);
--> statement-breakpoint
ALTER TABLE "mark_corrections" ADD CONSTRAINT "mark_corrections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mark_corrections" ADD CONSTRAINT "mark_corrections_corrected_by_user_id_users_id_fk" FOREIGN KEY ("corrected_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mark_corrections" ADD CONSTRAINT "mark_corrections_mark_fk" FOREIGN KEY ("tenant_id","mark_id") REFERENCES "public"."marks"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mark_corrections_sheet_idx" ON "mark_corrections" USING btree ("tenant_id","mark_sheet_id");--> statement-breakpoint
CREATE INDEX "mark_corrections_mark_idx" ON "mark_corrections" USING btree ("tenant_id","mark_id");--> statement-breakpoint
-- Phase 22B.1 (ADR-0029). Sheet states move one step forward only; corrections are the only change to a submitted
-- mark. Down path (not run automatically): drizzle/down/0031_mark_states.down.sql
CREATE FUNCTION mark_corrections_never_changed() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'a mark correction is never changed or deleted'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'mark_corrections_frozen';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER mark_corrections_no_update BEFORE UPDATE OR DELETE ON mark_corrections FOR EACH ROW EXECUTE FUNCTION mark_corrections_never_changed();
--> statement-breakpoint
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
  -- One step forward at a time; who did each step, and when, never changes afterwards.
  IF NOT ((NEW.status = OLD.status)
       OR (OLD.status = 'draft' AND NEW.status = 'submitted')
       OR (OLD.status = 'submitted' AND NEW.status = 'in_review')
       OR (OLD.status = 'in_review' AND NEW.status = 'published')) THEN
    RAISE EXCEPTION 'a mark sheet moves draft → submitted → in review → published, one step at a time'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'mark_sheets_transition_invalid';
  END IF;
  IF (OLD.submitted_by_user_id IS NOT NULL AND (NEW.submitted_by_user_id, NEW.submitted_at)
        IS DISTINCT FROM (OLD.submitted_by_user_id, OLD.submitted_at))
     OR (OLD.approved_by_user_id IS NOT NULL AND (NEW.approved_by_user_id, NEW.approved_at)
        IS DISTINCT FROM (OLD.approved_by_user_id, OLD.approved_at))
     OR (OLD.published_by_user_id IS NOT NULL AND (NEW.published_by_user_id, NEW.published_at)
        IS DISTINCT FROM (OLD.published_by_user_id, OLD.published_at)) THEN
    RAISE EXCEPTION 'who submitted, approved and published a sheet never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'mark_sheets_transition_invalid';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION marks_guard() RETURNS trigger AS $$
DECLARE
  target marks;
  sheet_status text;
  maximum numeric;
BEGIN
  target := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  -- FOR SHARE: a concurrent submit waits for this change, and this change waits for a running submit.
  SELECT s.status INTO sheet_status FROM mark_sheets s
    WHERE s.tenant_id = target.tenant_id AND s.id = target.mark_sheet_id FOR SHARE;
  IF TG_OP = 'UPDATE' AND (NEW.tenant_id, NEW.mark_sheet_id, NEW.examination_subject_id, NEW.enrollment_id,
      NEW.branch_program_id, NEW.branch_id)
    IS DISTINCT FROM (OLD.tenant_id, OLD.mark_sheet_id, OLD.examination_subject_id, OLD.enrollment_id,
      OLD.branch_program_id, OLD.branch_id) THEN
    RAISE EXCEPTION 'a mark cannot move to another sheet or student'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'marks_identity_frozen';
  END IF;
  IF sheet_status = 'draft' THEN
    IF TG_OP <> 'DELETE' AND NEW.correction_id IS NOT NULL THEN
      RAISE EXCEPTION 'a draft mark is not corrected'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'marks_locked';
    END IF;
  ELSIF TG_OP <> 'UPDATE'
     OR NEW.correction_id IS NULL OR NEW.correction_id IS NOT DISTINCT FROM OLD.correction_id
     OR NOT EXISTS (
       SELECT 1 FROM mark_corrections c
       WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.correction_id AND c.mark_id = OLD.id
         AND (c.previous_absent, c.previous_marks) IS NOT DISTINCT FROM (OLD.absent, OLD.marks_obtained)
         AND (c.new_absent, c.new_marks) IS NOT DISTINCT FROM (NEW.absent, NEW.marks_obtained)) THEN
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
--> statement-breakpoint
-- A correction applies to the current value of a mark on a submitted sheet, records the sheet's state, and its new
-- value is within the paper's maximum.
CREATE FUNCTION mark_corrections_check() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM marks m
    JOIN mark_sheets s ON s.tenant_id = m.tenant_id AND s.id = m.mark_sheet_id
    JOIN examination_subjects p ON p.tenant_id = m.tenant_id AND p.id = m.examination_subject_id
    WHERE m.tenant_id = NEW.tenant_id AND m.id = NEW.mark_id AND m.mark_sheet_id = NEW.mark_sheet_id
      AND s.status <> 'draft' AND s.status = NEW.sheet_status
      AND (m.absent, m.marks_obtained) IS NOT DISTINCT FROM (NEW.previous_absent, NEW.previous_marks)
      AND (NEW.new_marks IS NULL OR NEW.new_marks <= p.max_marks)) THEN
    RAISE EXCEPTION 'a correction applies to the current mark of a submitted sheet'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'mark_corrections_target_valid';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER mark_corrections_check BEFORE INSERT ON mark_corrections FOR EACH ROW EXECUTE FUNCTION mark_corrections_check();
