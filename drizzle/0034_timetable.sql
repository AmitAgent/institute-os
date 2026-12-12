CREATE TABLE "classrooms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"name" text NOT NULL,
	"capacity" integer,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "classrooms_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "classrooms_tenant_id_branch_key" UNIQUE("tenant_id","id","branch_id"),
	CONSTRAINT "classrooms_name_valid" CHECK (btrim("classrooms"."name") <> '' AND char_length("classrooms"."name") <= 60),
	CONSTRAINT "classrooms_capacity_valid" CHECK ("classrooms"."capacity" IS NULL OR "classrooms"."capacity" BETWEEN 1 AND 1000)
);
--> statement-breakpoint
CREATE TABLE "timetable_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"name" text NOT NULL,
	"starts_at" time NOT NULL,
	"ends_at" time NOT NULL,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "timetable_sessions_tenant_id_branch_key" UNIQUE("tenant_id","id","branch_id"),
	CONSTRAINT "timetable_sessions_name_valid" CHECK (btrim("timetable_sessions"."name") <> '' AND char_length("timetable_sessions"."name") <= 40),
	CONSTRAINT "timetable_sessions_order" CHECK ("timetable_sessions"."ends_at" > "timetable_sessions"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "timetable_slots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"section_id" uuid,
	"batch_id" uuid,
	"subject_id" uuid,
	"staff_id" uuid,
	"classroom_id" uuid,
	"period_id" uuid,
	"weekday" integer NOT NULL,
	"starts_at" time NOT NULL,
	"ends_at" time NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"published_by_user_id" uuid,
	"published_at" timestamp (3) with time zone,
	"retired_by_user_id" uuid,
	"retired_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "timetable_slots_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "timetable_slots_group_valid" CHECK (("timetable_slots"."section_id" IS NULL) <> ("timetable_slots"."batch_id" IS NULL)),
	CONSTRAINT "timetable_slots_weekday" CHECK ("timetable_slots"."weekday" BETWEEN 1 AND 7),
	CONSTRAINT "timetable_slots_order" CHECK ("timetable_slots"."ends_at" > "timetable_slots"."starts_at"),
	CONSTRAINT "timetable_slots_status_valid" CHECK ("timetable_slots"."status" IN ('draft', 'published', 'retired')),
	CONSTRAINT "timetable_slots_state_fields" CHECK (("timetable_slots"."published_by_user_id" IS NULL) = ("timetable_slots"."published_at" IS NULL)
        AND ("timetable_slots"."status" = 'published') <= ("timetable_slots"."published_at" IS NOT NULL)
        AND ("timetable_slots"."status" = 'retired') = ("timetable_slots"."retired_at" IS NOT NULL)
        AND ("timetable_slots"."retired_by_user_id" IS NULL) = ("timetable_slots"."retired_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "classrooms" ADD CONSTRAINT "classrooms_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "classrooms" ADD CONSTRAINT "classrooms_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_sessions" ADD CONSTRAINT "timetable_sessions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_sessions" ADD CONSTRAINT "timetable_sessions_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_slots" ADD CONSTRAINT "timetable_slots_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_slots" ADD CONSTRAINT "timetable_slots_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_slots" ADD CONSTRAINT "timetable_slots_published_by_user_id_users_id_fk" FOREIGN KEY ("published_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_slots" ADD CONSTRAINT "timetable_slots_retired_by_user_id_users_id_fk" FOREIGN KEY ("retired_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_slots" ADD CONSTRAINT "timetable_slots_section_fk" FOREIGN KEY ("tenant_id","section_id","branch_program_id","branch_id") REFERENCES "public"."school_sections"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_slots" ADD CONSTRAINT "timetable_slots_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."coaching_batches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_slots" ADD CONSTRAINT "timetable_slots_subject_fk" FOREIGN KEY ("tenant_id","subject_id","branch_program_id") REFERENCES "public"."subjects"("tenant_id","id","branch_program_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_slots" ADD CONSTRAINT "timetable_slots_staff_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_slots" ADD CONSTRAINT "timetable_slots_classroom_fk" FOREIGN KEY ("tenant_id","classroom_id","branch_id") REFERENCES "public"."classrooms"("tenant_id","id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "timetable_slots" ADD CONSTRAINT "timetable_slots_period_fk" FOREIGN KEY ("tenant_id","period_id","branch_id") REFERENCES "public"."timetable_sessions"("tenant_id","id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "classrooms_branch_name_lower_key" ON "classrooms" USING btree ("tenant_id","branch_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "timetable_sessions_branch_name_lower_key" ON "timetable_sessions" USING btree ("tenant_id","branch_id",lower("name"));--> statement-breakpoint
CREATE INDEX "timetable_slots_status_day_idx" ON "timetable_slots" USING btree ("tenant_id","status","weekday");--> statement-breakpoint
CREATE INDEX "timetable_slots_section_idx" ON "timetable_slots" USING btree ("tenant_id","section_id");--> statement-breakpoint
CREATE INDEX "timetable_slots_batch_idx" ON "timetable_slots" USING btree ("tenant_id","batch_id");--> statement-breakpoint
CREATE INDEX "timetable_slots_staff_idx" ON "timetable_slots" USING btree ("tenant_id","staff_id");--> statement-breakpoint
-- Phase 24A.1 (ADR-0031). Down path (not run automatically): drizzle/down/0034_timetable.down.sql
CREATE TRIGGER classrooms_set_updated_at BEFORE UPDATE ON classrooms FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER timetable_slots_set_updated_at BEFORE UPDATE ON timetable_slots FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- Drafts change and may be deleted; a published slot is only retired; a retired slot never changes. Publishing takes
-- a per-institute lock and refuses any overlap with a published slot of the same teacher, room or group.
CREATE FUNCTION timetable_slots_guard() RETURNS trigger AS $$
DECLARE
  clash text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'a published slot is retired, never deleted'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'timetable_slots_frozen';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'a slot starts as a draft'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'timetable_slots_transition_invalid';
    END IF;
  ELSE
    IF NOT (OLD.status = 'draft' OR (OLD.status = 'published' AND NEW.status = 'retired')) THEN
      RAISE EXCEPTION 'a published slot can only be retired, and a retired slot never changes'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'timetable_slots_frozen';
    END IF;
    IF OLD.status = 'published' AND (NEW.branch_program_id, NEW.branch_id, NEW.section_id, NEW.batch_id,
        NEW.subject_id, NEW.staff_id, NEW.classroom_id, NEW.period_id, NEW.weekday, NEW.starts_at, NEW.ends_at,
        NEW.published_by_user_id, NEW.published_at)
      IS DISTINCT FROM (OLD.branch_program_id, OLD.branch_id, OLD.section_id, OLD.batch_id, OLD.subject_id,
        OLD.staff_id, OLD.classroom_id, OLD.period_id, OLD.weekday, OLD.starts_at, OLD.ends_at,
        OLD.published_by_user_id, OLD.published_at) THEN
      RAISE EXCEPTION 'a published slot can only be retired'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'timetable_slots_frozen';
    END IF;
    IF OLD.status = 'draft' AND NEW.status = 'retired' THEN
      RAISE EXCEPTION 'delete a draft slot instead of retiring it'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'timetable_slots_transition_invalid';
    END IF;
  END IF;
  IF NEW.batch_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM coaching_batches b JOIN coaching_courses c ON c.tenant_id = b.tenant_id AND c.id = b.course_id
      WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.batch_id
        AND c.branch_program_id = NEW.branch_program_id AND c.branch_id = NEW.branch_id) THEN
    RAISE EXCEPTION 'the batch must belong to the slot''s branch and program'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'timetable_slots_batch_pair';
  END IF;
  IF NEW.status = 'published' AND (TG_OP = 'INSERT' OR OLD.status = 'draft') THEN
    -- One publisher at a time per institute, so two clashing drafts cannot be published side by side.
    PERFORM pg_advisory_xact_lock(hashtext('timetable:' || NEW.tenant_id::text));
    SELECT CASE
        WHEN NEW.staff_id IS NOT NULL AND s.staff_id = NEW.staff_id THEN 'teacher'
        WHEN NEW.classroom_id IS NOT NULL AND s.classroom_id = NEW.classroom_id THEN 'classroom'
        ELSE 'group' END
      INTO clash
      FROM timetable_slots s
      WHERE s.tenant_id = NEW.tenant_id AND s.id <> NEW.id AND s.status = 'published'
        AND s.weekday = NEW.weekday AND s.starts_at < NEW.ends_at AND NEW.starts_at < s.ends_at
        AND ((NEW.staff_id IS NOT NULL AND s.staff_id = NEW.staff_id)
          OR (NEW.classroom_id IS NOT NULL AND s.classroom_id = NEW.classroom_id)
          OR s.section_id = NEW.section_id OR s.batch_id = NEW.batch_id)
      LIMIT 1;
    IF clash IS NOT NULL THEN
      RAISE EXCEPTION 'this slot clashes with a published slot (%)', clash
        USING ERRCODE = 'check_violation', CONSTRAINT = 'timetable_slots_conflict';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER timetable_slots_guard BEFORE INSERT OR UPDATE OR DELETE ON timetable_slots FOR EACH ROW EXECUTE FUNCTION timetable_slots_guard();
