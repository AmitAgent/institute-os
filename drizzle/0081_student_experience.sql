CREATE TABLE "activity_choice_sets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"section_id" uuid,
	"batch_id" uuid,
	"concept_id" uuid NOT NULL,
	"activity_ids" jsonb NOT NULL,
	"set_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "activity_choice_sets_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "activity_choice_sets_valid" CHECK (("activity_choice_sets"."section_id" IS NULL) <> ("activity_choice_sets"."batch_id" IS NULL)
        AND jsonb_typeof("activity_choice_sets"."activity_ids") = 'array' AND jsonb_array_length("activity_choice_sets"."activity_ids") BETWEEN 1 AND 3)
);
--> statement-breakpoint
CREATE TABLE "creative_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"section_id" uuid,
	"batch_id" uuid,
	"concept_id" uuid,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"instructions" text NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "creative_tasks_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "creative_tasks_valid" CHECK (("creative_tasks"."section_id" IS NULL) <> ("creative_tasks"."batch_id" IS NULL)
        AND "creative_tasks"."kind" IN ('draw', 'build', 'make', 'explain')
        AND btrim("creative_tasks"."title") <> '' AND char_length("creative_tasks"."title") <= 120
        AND btrim("creative_tasks"."instructions") <> '' AND char_length("creative_tasks"."instructions") <= 800)
);
--> statement-breakpoint
CREATE TABLE "student_interests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"interest" text NOT NULL,
	"added_by" text NOT NULL,
	"added_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_interests_valid" CHECK ("student_interests"."added_by" IN ('student', 'guardian')
        AND btrim("student_interests"."interest") <> '' AND char_length("student_interests"."interest") <= 40)
);
--> statement-breakpoint
CREATE TABLE "student_reflections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"activity_id" uuid NOT NULL,
	"answers" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_reflections_attempt_key" UNIQUE("tenant_id","attempt_id"),
	CONSTRAINT "student_reflections_answers_valid" CHECK (jsonb_typeof("student_reflections"."answers") = 'object' AND pg_column_size("student_reflections"."answers") <= 2000)
);
--> statement-breakpoint
ALTER TABLE "learning_activities" ADD COLUMN "offline_alternative" text DEFAULT 'Ask your teacher for this on paper: write or draw your answers and show them to your teacher.' NOT NULL;--> statement-breakpoint
ALTER TABLE "activity_choice_sets" ADD CONSTRAINT "activity_choice_sets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_choice_sets" ADD CONSTRAINT "activity_choice_sets_set_by_user_id_users_id_fk" FOREIGN KEY ("set_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_choice_sets" ADD CONSTRAINT "activity_choice_sets_section_fk" FOREIGN KEY ("tenant_id","section_id") REFERENCES "public"."school_sections"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_choice_sets" ADD CONSTRAINT "activity_choice_sets_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."coaching_batches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_choice_sets" ADD CONSTRAINT "activity_choice_sets_concept_fk" FOREIGN KEY ("tenant_id","concept_id") REFERENCES "public"."concepts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_tasks" ADD CONSTRAINT "creative_tasks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_tasks" ADD CONSTRAINT "creative_tasks_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_tasks" ADD CONSTRAINT "creative_tasks_section_fk" FOREIGN KEY ("tenant_id","section_id") REFERENCES "public"."school_sections"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_tasks" ADD CONSTRAINT "creative_tasks_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."coaching_batches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_tasks" ADD CONSTRAINT "creative_tasks_concept_fk" FOREIGN KEY ("tenant_id","concept_id") REFERENCES "public"."concepts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_interests" ADD CONSTRAINT "student_interests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_interests" ADD CONSTRAINT "student_interests_added_by_user_id_users_id_fk" FOREIGN KEY ("added_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_interests" ADD CONSTRAINT "student_interests_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_reflections" ADD CONSTRAINT "student_reflections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_reflections" ADD CONSTRAINT "student_reflections_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_reflections" ADD CONSTRAINT "student_reflections_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id") REFERENCES "public"."student_enrollments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_reflections" ADD CONSTRAINT "student_reflections_attempt_fk" FOREIGN KEY ("tenant_id","attempt_id") REFERENCES "public"."student_attempts"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_reflections" ADD CONSTRAINT "student_reflections_activity_fk" FOREIGN KEY ("tenant_id","activity_id") REFERENCES "public"."learning_activities"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "activity_choice_sets_section_key" ON "activity_choice_sets" USING btree ("tenant_id","section_id","concept_id") WHERE "activity_choice_sets"."section_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "activity_choice_sets_batch_key" ON "activity_choice_sets" USING btree ("tenant_id","batch_id","concept_id") WHERE "activity_choice_sets"."batch_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "student_interests_key" ON "student_interests" USING btree ("tenant_id","student_id",lower("interest"));--> statement-breakpoint
CREATE INDEX "student_reflections_enrollment_idx" ON "student_reflections" USING btree ("tenant_id","enrollment_id");--> statement-breakpoint
ALTER TABLE "learning_activities" ADD CONSTRAINT "learning_activities_offline_valid" CHECK (btrim("learning_activities"."offline_alternative") <> '' AND char_length("learning_activities"."offline_alternative") <= 400);--> statement-breakpoint
-- Phase 72 (ADR-0077): hand-written rules below.
CREATE TRIGGER activity_choice_sets_set_updated_at BEFORE UPDATE ON activity_choice_sets FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- A choice is only between published activities of the concept that are assigned to the same class or batch.
CREATE FUNCTION activity_choice_sets_guard() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(NEW.activity_ids) x WHERE NOT EXISTS (
    SELECT 1 FROM learning_activities a JOIN activity_assignments g ON g.tenant_id = a.tenant_id AND g.activity_id = a.id
    WHERE a.tenant_id = NEW.tenant_id AND a.id::text = x AND a.status = 'published' AND a.concept_id = NEW.concept_id
      AND (g.section_id = NEW.section_id OR g.batch_id = NEW.batch_id))) THEN
    RAISE EXCEPTION 'choices are published activities of the concept for this class or batch'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'activity_choice_sets_activities_valid';
  END IF;
  IF (SELECT count(DISTINCT x) FROM jsonb_array_elements_text(NEW.activity_ids) x) <> jsonb_array_length(NEW.activity_ids) THEN
    RAISE EXCEPTION 'an activity appears twice'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'activity_choice_sets_activities_valid';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER activity_choice_sets_guard BEFORE INSERT OR UPDATE ON activity_choice_sets FOR EACH ROW EXECUTE FUNCTION activity_choice_sets_guard();
--> statement-breakpoint
CREATE FUNCTION creative_tasks_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'creative tasks are archived, not deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'creative_tasks_kept';
  END IF;
  IF OLD.archived_at IS NOT NULL OR (to_jsonb(NEW) - 'archived_at') IS DISTINCT FROM (to_jsonb(OLD) - 'archived_at') THEN
    RAISE EXCEPTION 'a creative task is only archived'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'creative_tasks_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER creative_tasks_guard BEFORE UPDATE OR DELETE ON creative_tasks FOR EACH ROW EXECUTE FUNCTION creative_tasks_guard();
--> statement-breakpoint
-- A reflection belongs to the student's own handed-in attempt; it is written once (the student may delete it).
CREATE FUNCTION student_reflections_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'a reflection is written once; delete it to write another'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'student_reflections_frozen';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM student_attempts t WHERE t.tenant_id = NEW.tenant_id AND t.id = NEW.attempt_id
    AND t.student_id = NEW.student_id AND t.enrollment_id = NEW.enrollment_id AND t.activity_id = NEW.activity_id
    AND t.status = 'submitted') THEN
    RAISE EXCEPTION 'a reflection follows the student''s own handed-in attempt'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'student_reflections_own_attempt';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER student_reflections_guard BEFORE INSERT OR UPDATE ON student_reflections FOR EACH ROW EXECUTE FUNCTION student_reflections_guard();
