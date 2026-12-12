CREATE TABLE "lesson_progress" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"section_id" uuid,
	"batch_id" uuid,
	"status" text NOT NULL,
	"note" text,
	"updated_by_user_id" uuid NOT NULL,
	"completed_on" date,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lesson_progress_unit_group_key" UNIQUE NULLS NOT DISTINCT("tenant_id","unit_id","section_id","batch_id"),
	CONSTRAINT "lesson_progress_group_valid" CHECK (("lesson_progress"."section_id" IS NULL) <> ("lesson_progress"."batch_id" IS NULL)),
	CONSTRAINT "lesson_progress_status_valid" CHECK ("lesson_progress"."status" IN ('planned', 'in_progress', 'completed')),
	CONSTRAINT "lesson_progress_note_valid" CHECK ("lesson_progress"."note" IS NULL OR char_length("lesson_progress"."note") <= 500),
	CONSTRAINT "lesson_progress_completed_valid" CHECK (("lesson_progress"."status" = 'completed') = ("lesson_progress"."completed_on" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "syllabus_units" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"title" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "syllabus_units_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "syllabus_units_tenant_id_pair_key" UNIQUE("tenant_id","id","subject_id","branch_program_id"),
	CONSTRAINT "syllabus_units_title_valid" CHECK (btrim("syllabus_units"."title") <> '' AND char_length("syllabus_units"."title") <= 150),
	CONSTRAINT "syllabus_units_sort_order_valid" CHECK ("syllabus_units"."sort_order" BETWEEN 0 AND 1000)
);
--> statement-breakpoint
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_unit_fk" FOREIGN KEY ("tenant_id","unit_id","subject_id","branch_program_id") REFERENCES "public"."syllabus_units"("tenant_id","id","subject_id","branch_program_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_section_fk" FOREIGN KEY ("tenant_id","section_id","branch_program_id","branch_id") REFERENCES "public"."school_sections"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."coaching_batches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "syllabus_units" ADD CONSTRAINT "syllabus_units_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "syllabus_units" ADD CONSTRAINT "syllabus_units_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "syllabus_units" ADD CONSTRAINT "syllabus_units_subject_fk" FOREIGN KEY ("tenant_id","subject_id","branch_program_id") REFERENCES "public"."subjects"("tenant_id","id","branch_program_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lesson_progress_section_idx" ON "lesson_progress" USING btree ("tenant_id","section_id");--> statement-breakpoint
CREATE INDEX "lesson_progress_batch_idx" ON "lesson_progress" USING btree ("tenant_id","batch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "syllabus_units_subject_title_lower_key" ON "syllabus_units" USING btree ("tenant_id","subject_id",lower("title"));--> statement-breakpoint
CREATE INDEX "syllabus_units_subject_idx" ON "syllabus_units" USING btree ("tenant_id","subject_id","sort_order");--> statement-breakpoint
-- Phase 24B (ADR-0031). Down path (not run automatically): drizzle/down/0035_syllabus_progress.down.sql
CREATE TRIGGER lesson_progress_set_updated_at BEFORE UPDATE ON lesson_progress FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- Units with progress are archived, never deleted; their subject and pair never move.
CREATE FUNCTION syllabus_units_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM lesson_progress p WHERE p.tenant_id = OLD.tenant_id AND p.unit_id = OLD.id) THEN
      RAISE EXCEPTION 'a unit with recorded progress is archived, never deleted'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'syllabus_units_in_use';
    END IF;
    RETURN OLD;
  END IF;
  IF (NEW.tenant_id, NEW.subject_id, NEW.branch_program_id, NEW.created_by_user_id)
     IS DISTINCT FROM (OLD.tenant_id, OLD.subject_id, OLD.branch_program_id, OLD.created_by_user_id) THEN
    RAISE EXCEPTION 'a unit stays with its subject'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'syllabus_units_identity_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER syllabus_units_guard BEFORE UPDATE OR DELETE ON syllabus_units FOR EACH ROW EXECUTE FUNCTION syllabus_units_guard();
--> statement-breakpoint
-- Progress belongs to one unit and one group for good, is never deleted, and a batch must sit in the unit's pair.
CREATE FUNCTION lesson_progress_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'lesson progress is never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'lesson_progress_never_deleted';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.tenant_id, NEW.unit_id, NEW.subject_id, NEW.branch_program_id, NEW.branch_id,
      NEW.section_id, NEW.batch_id)
     IS DISTINCT FROM (OLD.tenant_id, OLD.unit_id, OLD.subject_id, OLD.branch_program_id, OLD.branch_id,
      OLD.section_id, OLD.batch_id) THEN
    RAISE EXCEPTION 'progress stays with its unit and group'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'lesson_progress_identity_frozen';
  END IF;
  IF NEW.batch_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM coaching_batches b JOIN coaching_courses c ON c.tenant_id = b.tenant_id AND c.id = b.course_id
      WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.batch_id
        AND c.branch_program_id = NEW.branch_program_id AND c.branch_id = NEW.branch_id) THEN
    RAISE EXCEPTION 'the batch must belong to the unit''s branch and program'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'lesson_progress_batch_pair';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER lesson_progress_guard BEFORE INSERT OR UPDATE OR DELETE ON lesson_progress FOR EACH ROW EXECUTE FUNCTION lesson_progress_guard();
