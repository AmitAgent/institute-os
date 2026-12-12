CREATE TABLE "mark_sheets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"examination_subject_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"section_id" uuid,
	"batch_id" uuid,
	"status" text DEFAULT 'draft' NOT NULL,
	"submitted_by_user_id" uuid,
	"submitted_at" timestamp (3) with time zone,
	"approved_by_user_id" uuid,
	"approved_at" timestamp (3) with time zone,
	"published_by_user_id" uuid,
	"published_at" timestamp (3) with time zone,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mark_sheets_tenant_id_paper_pair_branch_key" UNIQUE("tenant_id","id","examination_subject_id","branch_program_id","branch_id"),
	CONSTRAINT "mark_sheets_group_valid" CHECK (("mark_sheets"."section_id" IS NULL) <> ("mark_sheets"."batch_id" IS NULL)),
	CONSTRAINT "mark_sheets_status_valid" CHECK ("mark_sheets"."status" IN ('draft', 'submitted', 'in_review', 'published')),
	CONSTRAINT "mark_sheets_state_fields" CHECK ((("mark_sheets"."status" = 'draft') = ("mark_sheets"."submitted_by_user_id" IS NULL AND "mark_sheets"."submitted_at" IS NULL))
        AND (("mark_sheets"."status" IN ('in_review', 'published')) = ("mark_sheets"."approved_by_user_id" IS NOT NULL AND "mark_sheets"."approved_at" IS NOT NULL))
        AND (("mark_sheets"."status" = 'published') = ("mark_sheets"."published_by_user_id" IS NOT NULL AND "mark_sheets"."published_at" IS NOT NULL))),
	CONSTRAINT "mark_sheets_self_approval" CHECK ("mark_sheets"."approved_by_user_id" IS DISTINCT FROM "mark_sheets"."submitted_by_user_id" OR "mark_sheets"."approved_by_user_id" IS NULL),
	CONSTRAINT "mark_sheets_self_publication" CHECK ("mark_sheets"."published_by_user_id" IS DISTINCT FROM "mark_sheets"."submitted_by_user_id" OR "mark_sheets"."published_by_user_id" IS NULL)
);
--> statement-breakpoint
CREATE TABLE "marks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"mark_sheet_id" uuid NOT NULL,
	"examination_subject_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"absent" boolean DEFAULT false NOT NULL,
	"marks_obtained" numeric(6, 2),
	"correction_id" uuid,
	"entered_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "marks_paper_enrollment_key" UNIQUE("tenant_id","examination_subject_id","enrollment_id"),
	CONSTRAINT "marks_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "marks_value_valid" CHECK (("marks"."absent" AND "marks"."marks_obtained" IS NULL) OR (NOT "marks"."absent" AND "marks"."marks_obtained" IS NOT NULL AND "marks"."marks_obtained" >= 0))
);
--> statement-breakpoint
ALTER TABLE "mark_sheets" ADD CONSTRAINT "mark_sheets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mark_sheets" ADD CONSTRAINT "mark_sheets_submitted_by_user_id_users_id_fk" FOREIGN KEY ("submitted_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mark_sheets" ADD CONSTRAINT "mark_sheets_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mark_sheets" ADD CONSTRAINT "mark_sheets_published_by_user_id_users_id_fk" FOREIGN KEY ("published_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mark_sheets" ADD CONSTRAINT "mark_sheets_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mark_sheets" ADD CONSTRAINT "mark_sheets_paper_fk" FOREIGN KEY ("tenant_id","examination_subject_id","branch_program_id","branch_id") REFERENCES "public"."examination_subjects"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mark_sheets" ADD CONSTRAINT "mark_sheets_section_fk" FOREIGN KEY ("tenant_id","section_id","branch_program_id","branch_id") REFERENCES "public"."school_sections"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mark_sheets" ADD CONSTRAINT "mark_sheets_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."coaching_batches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marks" ADD CONSTRAINT "marks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marks" ADD CONSTRAINT "marks_entered_by_user_id_users_id_fk" FOREIGN KEY ("entered_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marks" ADD CONSTRAINT "marks_sheet_fk" FOREIGN KEY ("tenant_id","mark_sheet_id","examination_subject_id","branch_program_id","branch_id") REFERENCES "public"."mark_sheets"("tenant_id","id","examination_subject_id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marks" ADD CONSTRAINT "marks_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id","branch_program_id","branch_id") REFERENCES "public"."student_enrollments"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mark_sheets_section_key" ON "mark_sheets" USING btree ("tenant_id","examination_subject_id","section_id") WHERE "mark_sheets"."section_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "mark_sheets_batch_key" ON "mark_sheets" USING btree ("tenant_id","examination_subject_id","batch_id") WHERE "mark_sheets"."batch_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "mark_sheets_tenant_status_idx" ON "mark_sheets" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE INDEX "marks_sheet_idx" ON "marks" USING btree ("tenant_id","mark_sheet_id");--> statement-breakpoint
-- Phase 22A.2 (ADR-0029). Down path (not run automatically): drizzle/down/0030_marks.down.sql
CREATE TRIGGER mark_sheets_set_updated_at BEFORE UPDATE ON mark_sheets FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER marks_set_updated_at BEFORE UPDATE ON marks FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE FUNCTION mark_sheets_never_deleted() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'a mark sheet is never deleted'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'mark_sheets_never_deleted';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER mark_sheets_no_delete BEFORE DELETE ON mark_sheets FOR EACH ROW EXECUTE FUNCTION mark_sheets_never_deleted();
--> statement-breakpoint
-- A sheet starts as a draft, for a section of the examination's class and year or for the examination's batch.
-- Its paper and group never change. (22B.1 adds the state transitions to this function.)
CREATE FUNCTION mark_sheets_guard() RETURNS trigger AS $$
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
--> statement-breakpoint
CREATE TRIGGER mark_sheets_guard BEFORE INSERT OR UPDATE ON mark_sheets FOR EACH ROW EXECUTE FUNCTION mark_sheets_guard();
--> statement-breakpoint
-- Marks change only while their sheet is a draft (22B.1 adds corrections after that), never above the paper's maximum,
-- and never move to another sheet or student.
CREATE FUNCTION marks_guard() RETURNS trigger AS $$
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
--> statement-breakpoint
CREATE TRIGGER marks_guard BEFORE INSERT OR UPDATE OR DELETE ON marks FOR EACH ROW EXECUTE FUNCTION marks_guard();
--> statement-breakpoint
-- Once marking has started (a sheet exists), the paper's maximum and pass marks and the examination's scale are fixed.
CREATE OR REPLACE FUNCTION examination_subjects_guard() RETURNS trigger AS $$
BEGIN
  IF (NEW.tenant_id, NEW.examination_id, NEW.subject_id, NEW.branch_program_id, NEW.branch_id)
    IS DISTINCT FROM (OLD.tenant_id, OLD.examination_id, OLD.subject_id, OLD.branch_program_id, OLD.branch_id) THEN
    RAISE EXCEPTION 'a paper cannot move to another examination or subject'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'examination_subjects_identity_frozen';
  END IF;
  IF (NEW.max_marks, NEW.pass_marks) IS DISTINCT FROM (OLD.max_marks, OLD.pass_marks) AND EXISTS (
      SELECT 1 FROM mark_sheets s WHERE s.tenant_id = OLD.tenant_id AND s.examination_subject_id = OLD.id) THEN
    RAISE EXCEPTION 'the maximum and pass marks are fixed once marking has started'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'examination_subjects_marks_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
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
  IF TG_OP = 'UPDATE' AND NEW.grade_scale_id IS DISTINCT FROM OLD.grade_scale_id AND EXISTS (
      SELECT 1 FROM mark_sheets s JOIN examination_subjects p ON p.tenant_id = s.tenant_id AND p.id = s.examination_subject_id
      WHERE p.tenant_id = OLD.tenant_id AND p.examination_id = OLD.id) THEN
    RAISE EXCEPTION 'the grade scale is fixed once marking has started'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'examinations_scale_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
