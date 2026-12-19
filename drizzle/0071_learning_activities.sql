CREATE TABLE "activity_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"activity_id" uuid NOT NULL,
	"section_id" uuid,
	"batch_id" uuid,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "activity_assignments_target_key" UNIQUE NULLS NOT DISTINCT("tenant_id","activity_id","section_id","batch_id"),
	CONSTRAINT "activity_assignments_group_valid" CHECK (("activity_assignments"."section_id" IS NULL) <> ("activity_assignments"."batch_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "activity_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"type" text NOT NULL,
	"name" text NOT NULL,
	"body" text NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "activity_templates_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "activity_templates_type_valid" CHECK ("activity_templates"."type" IN ('explanation', 'worked_example', 'guided_practice', 'question_set', 'visual', 'offline_worksheet')),
	CONSTRAINT "activity_templates_name_valid" CHECK (btrim("activity_templates"."name") <> '' AND char_length("activity_templates"."name") <= 100),
	CONSTRAINT "activity_templates_body_valid" CHECK (btrim("activity_templates"."body") <> '' AND char_length("activity_templates"."body") <= 12000)
);
--> statement-breakpoint
CREATE TABLE "age_band_question_types" (
	"tenant_id" uuid NOT NULL,
	"band_id" uuid NOT NULL,
	"question_type" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "age_band_question_types_tenant_id_band_id_question_type_pk" PRIMARY KEY("tenant_id","band_id","question_type"),
	CONSTRAINT "age_band_question_types_type_valid" CHECK ("age_band_question_types"."question_type" IN ('true_false', 'multiple_choice', 'fill_blank', 'short_answer', 'worked_problem', 'long_answer'))
);
--> statement-breakpoint
CREATE TABLE "age_bands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"min_age" integer NOT NULL,
	"max_age" integer NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "age_bands_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "age_bands_name_valid" CHECK (btrim("age_bands"."name") <> '' AND char_length("age_bands"."name") <= 60),
	CONSTRAINT "age_bands_ages_valid" CHECK ("age_bands"."min_age" >= 3 AND "age_bands"."max_age" <= 25 AND "age_bands"."min_age" <= "age_bands"."max_age")
);
--> statement-breakpoint
CREATE TABLE "group_age_bands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"section_id" uuid,
	"batch_id" uuid,
	"band_id" uuid NOT NULL,
	"set_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_age_bands_group_key" UNIQUE NULLS NOT DISTINCT("tenant_id","section_id","batch_id"),
	CONSTRAINT "group_age_bands_group_valid" CHECK (("group_age_bands"."section_id" IS NULL) <> ("group_age_bands"."batch_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "learning_activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"objective_id" uuid,
	"branch_program_id" uuid NOT NULL,
	"type" text NOT NULL,
	"band_id" uuid NOT NULL,
	"language" text NOT NULL,
	"title" text NOT NULL,
	"content" jsonb NOT NULL,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source" text NOT NULL,
	"template_id" uuid,
	"status" text DEFAULT 'draft' NOT NULL,
	"unreviewed" boolean DEFAULT false NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp (3) with time zone,
	"published_by_user_id" uuid,
	"published_at" timestamp (3) with time zone,
	"archived_by_user_id" uuid,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "learning_activities_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "learning_activities_tenant_id_band_key" UNIQUE("tenant_id","id","band_id","branch_program_id"),
	CONSTRAINT "learning_activities_type_valid" CHECK ("learning_activities"."type" IN ('explanation', 'worked_example', 'guided_practice', 'question_set', 'visual', 'offline_worksheet')),
	CONSTRAINT "learning_activities_language_valid" CHECK ("learning_activities"."language" IN ('en', 'hi', 'hinglish')),
	CONSTRAINT "learning_activities_title_valid" CHECK (btrim("learning_activities"."title") <> '' AND char_length("learning_activities"."title") <= 150),
	CONSTRAINT "learning_activities_content_valid" CHECK (jsonb_typeof("learning_activities"."content") = 'object' AND pg_column_size("learning_activities"."content") <= 65536
        AND jsonb_typeof("learning_activities"."sources") = 'array' AND jsonb_array_length("learning_activities"."sources") <= 30),
	CONSTRAINT "learning_activities_source_valid" CHECK ("learning_activities"."source" IN ('teacher', 'ai_draft')),
	CONSTRAINT "learning_activities_status_valid" CHECK ("learning_activities"."status" IN ('draft', 'teacher_approved', 'published', 'archived')),
	CONSTRAINT "learning_activities_review_consistent" CHECK (("learning_activities"."reviewed_by_user_id" IS NULL) = ("learning_activities"."reviewed_at" IS NULL)
        AND ("learning_activities"."status" IN ('teacher_approved', 'published')) <= ("learning_activities"."reviewed_at" IS NOT NULL)
        AND NOT ("learning_activities"."unreviewed" AND "learning_activities"."status" IN ('teacher_approved', 'published'))
        AND ("learning_activities"."published_by_user_id" IS NULL) = ("learning_activities"."published_at" IS NULL)
        AND ("learning_activities"."status" = 'published') <= ("learning_activities"."published_at" IS NOT NULL)
        AND ("learning_activities"."status" = 'archived') = ("learning_activities"."archived_at" IS NOT NULL)
        AND ("learning_activities"."archived_by_user_id" IS NULL) = ("learning_activities"."archived_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "activity_assignments" ADD CONSTRAINT "activity_assignments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_assignments" ADD CONSTRAINT "activity_assignments_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_assignments" ADD CONSTRAINT "activity_assignments_activity_fk" FOREIGN KEY ("tenant_id","activity_id") REFERENCES "public"."learning_activities"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_assignments" ADD CONSTRAINT "activity_assignments_section_fk" FOREIGN KEY ("tenant_id","section_id") REFERENCES "public"."school_sections"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_assignments" ADD CONSTRAINT "activity_assignments_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."coaching_batches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_templates" ADD CONSTRAINT "activity_templates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_templates" ADD CONSTRAINT "activity_templates_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "age_band_question_types" ADD CONSTRAINT "age_band_question_types_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "age_band_question_types" ADD CONSTRAINT "age_band_question_types_band_fk" FOREIGN KEY ("tenant_id","band_id") REFERENCES "public"."age_bands"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "age_bands" ADD CONSTRAINT "age_bands_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_age_bands" ADD CONSTRAINT "group_age_bands_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_age_bands" ADD CONSTRAINT "group_age_bands_set_by_user_id_users_id_fk" FOREIGN KEY ("set_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_age_bands" ADD CONSTRAINT "group_age_bands_band_fk" FOREIGN KEY ("tenant_id","band_id") REFERENCES "public"."age_bands"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_age_bands" ADD CONSTRAINT "group_age_bands_section_fk" FOREIGN KEY ("tenant_id","section_id") REFERENCES "public"."school_sections"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_age_bands" ADD CONSTRAINT "group_age_bands_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."coaching_batches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_activities" ADD CONSTRAINT "learning_activities_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_activities" ADD CONSTRAINT "learning_activities_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_activities" ADD CONSTRAINT "learning_activities_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_activities" ADD CONSTRAINT "learning_activities_published_by_user_id_users_id_fk" FOREIGN KEY ("published_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_activities" ADD CONSTRAINT "learning_activities_archived_by_user_id_users_id_fk" FOREIGN KEY ("archived_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_activities" ADD CONSTRAINT "learning_activities_concept_fk" FOREIGN KEY ("tenant_id","concept_id") REFERENCES "public"."concepts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_activities" ADD CONSTRAINT "learning_activities_objective_fk" FOREIGN KEY ("tenant_id","objective_id","concept_id") REFERENCES "public"."learning_objectives"("tenant_id","id","concept_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_activities" ADD CONSTRAINT "learning_activities_band_fk" FOREIGN KEY ("tenant_id","band_id") REFERENCES "public"."age_bands"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_activities" ADD CONSTRAINT "learning_activities_template_fk" FOREIGN KEY ("tenant_id","template_id") REFERENCES "public"."activity_templates"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "learning_activities" ADD CONSTRAINT "learning_activities_program_fk" FOREIGN KEY ("tenant_id","branch_program_id") REFERENCES "public"."branch_programs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activity_assignments_section_idx" ON "activity_assignments" USING btree ("tenant_id","section_id");--> statement-breakpoint
CREATE INDEX "activity_assignments_batch_idx" ON "activity_assignments" USING btree ("tenant_id","batch_id");--> statement-breakpoint
CREATE INDEX "activity_templates_type_idx" ON "activity_templates" USING btree ("tenant_id","type");--> statement-breakpoint
CREATE UNIQUE INDEX "age_bands_name_key" ON "age_bands" USING btree ("tenant_id",lower("name"));--> statement-breakpoint
CREATE INDEX "learning_activities_concept_idx" ON "learning_activities" USING btree ("tenant_id","concept_id");--> statement-breakpoint
CREATE INDEX "learning_activities_status_idx" ON "learning_activities" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE TRIGGER age_bands_set_updated_at BEFORE UPDATE ON age_bands FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER group_age_bands_set_updated_at BEFORE UPDATE ON group_age_bands FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER activity_templates_set_updated_at BEFORE UPDATE ON activity_templates FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER learning_activities_set_updated_at BEFORE UPDATE ON learning_activities FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE FUNCTION activities_never_deleted() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'activities, templates and age bands are archived, never deleted'
    USING ERRCODE = 'check_violation', CONSTRAINT = TG_TABLE_NAME || '_kept';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER learning_activities_no_delete BEFORE DELETE ON learning_activities FOR EACH ROW EXECUTE FUNCTION activities_never_deleted();
--> statement-breakpoint
CREATE TRIGGER activity_templates_no_delete BEFORE DELETE ON activity_templates FOR EACH ROW EXECUTE FUNCTION activities_never_deleted();
--> statement-breakpoint
CREATE TRIGGER age_bands_no_delete BEFORE DELETE ON age_bands FOR EACH ROW EXECUTE FUNCTION activities_never_deleted();
--> statement-breakpoint
-- An activity starts as a draft; it is published only after a teacher approved it and only with at least one class or
-- batch; once published nothing changes but archiving.
CREATE FUNCTION learning_activities_guard() RETURNS trigger AS $$
DECLARE
  kept text[] := ARRAY['status', 'archived_by_user_id', 'archived_at', 'updated_at', 'published_by_user_id', 'published_at'];
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'an activity starts as a draft'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'learning_activities_transition_invalid';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.tenant_id, NEW.concept_id, NEW.branch_program_id, NEW.type, NEW.band_id, NEW.source, NEW.created_by_user_id)
    IS DISTINCT FROM (OLD.tenant_id, OLD.concept_id, OLD.branch_program_id, OLD.type, OLD.band_id, OLD.source, OLD.created_by_user_id) THEN
    RAISE EXCEPTION 'the concept, type, age band and source of an activity cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'learning_activities_identity_frozen';
  END IF;
  IF NOT ((NEW.status = OLD.status)
       OR (OLD.status = 'draft' AND NEW.status IN ('teacher_approved', 'archived'))
       OR (OLD.status = 'teacher_approved' AND NEW.status IN ('draft', 'published', 'archived'))
       OR (OLD.status = 'published' AND NEW.status = 'archived')) THEN
    RAISE EXCEPTION 'an activity moves draft → approved by a teacher → published → archived'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'learning_activities_transition_invalid';
  END IF;
  IF OLD.status = 'teacher_approved' AND NEW.status IN ('teacher_approved', 'published')
     AND (to_jsonb(NEW) - kept) IS DISTINCT FROM (to_jsonb(OLD) - kept) THEN
    RAISE EXCEPTION 'an approved activity changes only by going back to draft'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'learning_activities_published_frozen';
  END IF;
  IF OLD.status IN ('published', 'archived') AND (to_jsonb(NEW) - ARRAY['status', 'archived_by_user_id', 'archived_at', 'updated_at'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'archived_by_user_id', 'archived_at', 'updated_at']) THEN
    RAISE EXCEPTION 'a published activity cannot change; archive it and make another'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'learning_activities_published_frozen';
  END IF;
  IF OLD.status = 'archived' AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'an archived activity cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'learning_activities_published_frozen';
  END IF;
  IF NEW.status = 'published' AND OLD.status <> 'published' AND NOT EXISTS (
      SELECT 1 FROM activity_assignments a WHERE a.tenant_id = NEW.tenant_id AND a.activity_id = NEW.id) THEN
    RAISE EXCEPTION 'choose at least one class or batch before publishing'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'learning_activities_no_group';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER learning_activities_guard BEFORE INSERT OR UPDATE ON learning_activities FOR EACH ROW EXECUTE FUNCTION learning_activities_guard();
--> statement-breakpoint
-- Who an activity is for is fixed once it is published; a group of another age band or program is refused.
CREATE FUNCTION activity_assignments_guard() RETURNS trigger AS $$
DECLARE
  target activity_assignments;
  activity learning_activities;
  group_program uuid;
  group_band uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'an assignment never changes; remove it and add another before publishing'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'activity_assignments_frozen';
  END IF;
  target := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  SELECT * INTO activity FROM learning_activities a
    WHERE a.tenant_id = target.tenant_id AND a.id = target.activity_id FOR SHARE;
  IF activity.status NOT IN ('draft', 'teacher_approved') THEN
    RAISE EXCEPTION 'who an activity is for is fixed once it is published'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'activity_assignments_frozen';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF NEW.section_id IS NOT NULL THEN
    SELECT s.branch_program_id INTO group_program FROM school_sections s
      WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.section_id;
  ELSE
    SELECT c.branch_program_id INTO group_program FROM coaching_batches b
      JOIN coaching_courses c ON c.tenant_id = b.tenant_id AND c.id = b.course_id
      WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.batch_id;
  END IF;
  SELECT g.band_id INTO group_band FROM group_age_bands g
    WHERE g.tenant_id = NEW.tenant_id
      AND g.section_id IS NOT DISTINCT FROM NEW.section_id AND g.batch_id IS NOT DISTINCT FROM NEW.batch_id;
  IF group_program IS DISTINCT FROM activity.branch_program_id THEN
    RAISE EXCEPTION 'that class or batch is in another program'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'activity_assignments_group_invalid';
  END IF;
  IF group_band IS DISTINCT FROM activity.band_id THEN
    RAISE EXCEPTION 'that class or batch is in another age band'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'activity_assignments_wrong_band';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER activity_assignments_guard BEFORE INSERT OR UPDATE OR DELETE ON activity_assignments FOR EACH ROW EXECUTE FUNCTION activity_assignments_guard();
