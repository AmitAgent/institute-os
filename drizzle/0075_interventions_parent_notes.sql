CREATE TABLE "home_tips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"language" text NOT NULL,
	"tip" text NOT NULL,
	"written_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "home_tips_concept_language_key" UNIQUE("tenant_id","concept_id","language"),
	CONSTRAINT "home_tips_values_valid" CHECK ("home_tips"."language" IN ('en', 'hi') AND btrim("home_tips"."tip") <> '' AND char_length("home_tips"."tip") <= 300 AND "home_tips"."tip" !~ '[<>]')
);
--> statement-breakpoint
CREATE TABLE "intervention_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"section_id" uuid,
	"batch_id" uuid,
	"branch_id" uuid NOT NULL,
	"action" text NOT NULL,
	"plan" text NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"planned_on" date NOT NULL,
	"done_on" date,
	"outcome_note" text,
	"follow_up_on" date,
	"follow_up_done_at" timestamp (3) with time zone,
	"follow_up_note" text,
	"follow_up_evidence_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"recommendation_id" uuid,
	"task_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"change_reason" text,
	"created_by_user_id" uuid NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "intervention_records_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "intervention_records_one_group" CHECK (("intervention_records"."section_id" IS NULL) <> ("intervention_records"."batch_id" IS NULL)),
	CONSTRAINT "intervention_records_values_valid" CHECK ("intervention_records"."action" IN ('reteach', 'small_group', 'extra_practice', 'parent_conversation', 'other')
        AND "intervention_records"."status" IN ('planned', 'done', 'cancelled')
        AND btrim("intervention_records"."plan") <> '' AND char_length("intervention_records"."plan") <= 500
        AND ("intervention_records"."status" = 'done') = ("intervention_records"."done_on" IS NOT NULL)
        AND ("intervention_records"."outcome_note" IS NULL OR char_length("intervention_records"."outcome_note") <= 600)
        AND ("intervention_records"."follow_up_note" IS NULL OR char_length("intervention_records"."follow_up_note") <= 600)
        AND ("intervention_records"."follow_up_done_at" IS NULL) = ("intervention_records"."follow_up_note" IS NULL)
        AND ("intervention_records"."follow_up_done_at" IS NULL OR "intervention_records"."status" = 'done')
        AND ("intervention_records"."follow_up_on" IS NULL OR "intervention_records"."follow_up_on" >= "intervention_records"."planned_on")
        AND ("intervention_records"."done_on" IS NULL OR "intervention_records"."done_on" >= "intervention_records"."planned_on")
        AND ("intervention_records"."change_reason" IS NULL OR char_length("intervention_records"."change_reason") <= 300)
        AND jsonb_typeof("intervention_records"."follow_up_evidence_ids") = 'array' AND jsonb_array_length("intervention_records"."follow_up_evidence_ids") <= 50
        AND "intervention_records"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "intervention_students" (
	"tenant_id" uuid NOT NULL,
	"intervention_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "intervention_students_key" UNIQUE("tenant_id","intervention_id","enrollment_id")
);
--> statement-breakpoint
CREATE TABLE "intervention_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"intervention_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"replaced_by_user_id" uuid NOT NULL,
	"replaced_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "intervention_versions_key" UNIQUE("tenant_id","intervention_id","version")
);
--> statement-breakpoint
CREATE TABLE "weekly_learning_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"guardian_id" uuid NOT NULL,
	"week_start" date NOT NULL,
	"channel" text NOT NULL,
	"items" jsonb NOT NULL,
	"status" text NOT NULL,
	"skip_reason" text,
	"job_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "weekly_learning_notes_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "weekly_learning_notes_key" UNIQUE("tenant_id","guardian_id","week_start","channel"),
	CONSTRAINT "weekly_learning_notes_values_valid" CHECK ("weekly_learning_notes"."channel" IN ('whatsapp', 'email')
        AND extract(isodow from "weekly_learning_notes"."week_start") = 1
        AND jsonb_typeof("weekly_learning_notes"."items") = 'array' AND jsonb_array_length("weekly_learning_notes"."items") BETWEEN 1 AND 40
        AND pg_column_size("weekly_learning_notes"."items") <= 32768
        AND "weekly_learning_notes"."status" IN ('queued', 'skipped')
        AND ("weekly_learning_notes"."status" = 'queued') = ("weekly_learning_notes"."job_id" IS NOT NULL)
        AND ("weekly_learning_notes"."status" = 'skipped') = ("weekly_learning_notes"."skip_reason" IS NOT NULL)
        AND ("weekly_learning_notes"."skip_reason" IS NULL OR "weekly_learning_notes"."skip_reason" ~ '^[a-z0-9_]{1,60}$'))
);
--> statement-breakpoint
ALTER TABLE "message_templates" DROP CONSTRAINT "message_templates_event_valid";--> statement-breakpoint
ALTER TABLE "notification_event_channels" DROP CONSTRAINT "notification_event_channels_event_valid";--> statement-breakpoint
ALTER TABLE "notification_jobs" DROP CONSTRAINT "notification_jobs_event_valid";--> statement-breakpoint
ALTER TABLE "home_tips" ADD CONSTRAINT "home_tips_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_tips" ADD CONSTRAINT "home_tips_written_by_user_id_users_id_fk" FOREIGN KEY ("written_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "home_tips" ADD CONSTRAINT "home_tips_concept_fk" FOREIGN KEY ("tenant_id","concept_id") REFERENCES "public"."concepts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_records" ADD CONSTRAINT "intervention_records_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_records" ADD CONSTRAINT "intervention_records_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_records" ADD CONSTRAINT "intervention_records_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_records" ADD CONSTRAINT "intervention_records_concept_fk" FOREIGN KEY ("tenant_id","concept_id") REFERENCES "public"."concepts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_records" ADD CONSTRAINT "intervention_records_section_fk" FOREIGN KEY ("tenant_id","section_id") REFERENCES "public"."school_sections"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_records" ADD CONSTRAINT "intervention_records_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."coaching_batches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_records" ADD CONSTRAINT "intervention_records_recommendation_fk" FOREIGN KEY ("tenant_id","recommendation_id") REFERENCES "public"."learning_recommendations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_records" ADD CONSTRAINT "intervention_records_task_fk" FOREIGN KEY ("tenant_id","task_id") REFERENCES "public"."tasks"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_students" ADD CONSTRAINT "intervention_students_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_students" ADD CONSTRAINT "intervention_students_intervention_fk" FOREIGN KEY ("tenant_id","intervention_id") REFERENCES "public"."intervention_records"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_students" ADD CONSTRAINT "intervention_students_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id") REFERENCES "public"."student_enrollments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_students" ADD CONSTRAINT "intervention_students_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_versions" ADD CONSTRAINT "intervention_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_versions" ADD CONSTRAINT "intervention_versions_replaced_by_user_id_users_id_fk" FOREIGN KEY ("replaced_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "intervention_versions" ADD CONSTRAINT "intervention_versions_intervention_fk" FOREIGN KEY ("tenant_id","intervention_id") REFERENCES "public"."intervention_records"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weekly_learning_notes" ADD CONSTRAINT "weekly_learning_notes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weekly_learning_notes" ADD CONSTRAINT "weekly_learning_notes_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weekly_learning_notes" ADD CONSTRAINT "weekly_learning_notes_guardian_fk" FOREIGN KEY ("tenant_id","guardian_id") REFERENCES "public"."guardians"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weekly_learning_notes" ADD CONSTRAINT "weekly_learning_notes_job_fk" FOREIGN KEY ("tenant_id","job_id") REFERENCES "public"."notification_jobs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "intervention_records_follow_up_idx" ON "intervention_records" USING btree ("tenant_id","status","follow_up_on");--> statement-breakpoint
CREATE INDEX "intervention_records_concept_idx" ON "intervention_records" USING btree ("tenant_id","concept_id");--> statement-breakpoint
CREATE INDEX "intervention_students_enrollment_idx" ON "intervention_students" USING btree ("tenant_id","enrollment_id");--> statement-breakpoint
ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_event_valid" CHECK ("message_templates"."event" IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder', 'result', 'result_corrected', 'class_cover', 'learning_note'));--> statement-breakpoint
ALTER TABLE "notification_event_channels" ADD CONSTRAINT "notification_event_channels_event_valid" CHECK ("notification_event_channels"."event" IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder', 'result', 'result_corrected', 'class_cover', 'learning_note'));--> statement-breakpoint
ALTER TABLE "notification_jobs" ADD CONSTRAINT "notification_jobs_event_valid" CHECK ("notification_jobs"."event" IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder', 'result', 'result_corrected', 'class_cover', 'learning_note'));--> statement-breakpoint
CREATE TRIGGER intervention_records_set_updated_at BEFORE UPDATE ON intervention_records FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER home_tips_set_updated_at BEFORE UPDATE ON home_tips FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER weekly_learning_notes_set_updated_at BEFORE UPDATE ON weekly_learning_notes FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- Phase 64 (ADR-0069). An intervention is never deleted, and what it is about (concept, class or batch, who made it)
-- never changes. Every other change raises the version by one and keeps the earlier row in intervention_versions, so
-- the history survives every correction. A linked next step must be an accepted one of the same concept and group.
CREATE FUNCTION intervention_records_guard() RETURNS trigger AS $$
DECLARE
  rec learning_recommendations;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'interventions are kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'intervention_records_kept';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 1 THEN
      RAISE EXCEPTION 'a new intervention starts at version 1'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'intervention_records_version';
    END IF;
  ELSE
    IF (NEW.tenant_id, NEW.concept_id, NEW.section_id, NEW.batch_id, NEW.branch_id, NEW.created_by_user_id, NEW.created_at)
      IS DISTINCT FROM (OLD.tenant_id, OLD.concept_id, OLD.section_id, OLD.batch_id, OLD.branch_id, OLD.created_by_user_id, OLD.created_at) THEN
      RAISE EXCEPTION 'what an intervention is about cannot change'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'intervention_records_identity_frozen';
    END IF;
    IF NEW.version <> OLD.version + 1 THEN
      RAISE EXCEPTION 'every change raises the version by one'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'intervention_records_version';
    END IF;
    INSERT INTO intervention_versions (tenant_id, intervention_id, version, snapshot, replaced_by_user_id)
    VALUES (OLD.tenant_id, OLD.id, OLD.version, to_jsonb(OLD), NEW.updated_by_user_id);
  END IF;
  IF NEW.recommendation_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.recommendation_id IS DISTINCT FROM OLD.recommendation_id) THEN
    SELECT * INTO rec FROM learning_recommendations r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.recommendation_id;
    IF rec.status NOT IN ('accepted', 'edited') OR rec.concept_id IS DISTINCT FROM NEW.concept_id
      OR rec.section_id IS DISTINCT FROM NEW.section_id OR rec.batch_id IS DISTINCT FROM NEW.batch_id THEN
      RAISE EXCEPTION 'only an accepted next step of the same concept and class can be linked'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'intervention_records_recommendation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER intervention_records_guard BEFORE INSERT OR UPDATE OR DELETE ON intervention_records FOR EACH ROW EXECUTE FUNCTION intervention_records_guard();
--> statement-breakpoint
CREATE FUNCTION intervention_versions_guard() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'earlier versions of an intervention are kept as they were'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'intervention_versions_frozen';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER intervention_versions_guard BEFORE UPDATE OR DELETE ON intervention_versions FOR EACH ROW EXECUTE FUNCTION intervention_versions_guard();
--> statement-breakpoint
-- The children of an intervention are fixed when it is made, and belong to its program.
CREATE FUNCTION intervention_students_guard() RETURNS trigger AS $$
DECLARE
  rec intervention_records;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'who an intervention was for cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'intervention_students_frozen';
  END IF;
  SELECT * INTO rec FROM intervention_records r WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.intervention_id;
  IF rec.version <> 1 THEN
    RAISE EXCEPTION 'children are added only when the intervention is made'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'intervention_students_frozen';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM student_enrollments e JOIN concepts k ON k.tenant_id = e.tenant_id AND k.id = rec.concept_id
    WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.enrollment_id AND e.student_id = NEW.student_id
      AND e.branch_program_id = k.branch_program_id) THEN
    RAISE EXCEPTION 'the enrollment belongs to another student or program'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'intervention_students_mismatch';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER intervention_students_guard BEFORE INSERT OR UPDATE OR DELETE ON intervention_students FOR EACH ROW EXECUTE FUNCTION intervention_students_guard();
--> statement-breakpoint
-- A weekly note keeps who, which week, which channel and what it said; only a skipped row can be queued later.
CREATE FUNCTION weekly_learning_notes_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'weekly notes are kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'weekly_learning_notes_kept';
  END IF;
  IF (NEW.tenant_id, NEW.student_id, NEW.guardian_id, NEW.week_start, NEW.channel, NEW.items, NEW.created_at)
    IS DISTINCT FROM (OLD.tenant_id, OLD.student_id, OLD.guardian_id, OLD.week_start, OLD.channel, OLD.items, OLD.created_at)
    OR OLD.status = 'queued' THEN
    RAISE EXCEPTION 'a queued weekly note cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'weekly_learning_notes_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER weekly_learning_notes_guard BEFORE UPDATE OR DELETE ON weekly_learning_notes FOR EACH ROW EXECUTE FUNCTION weekly_learning_notes_guard();
