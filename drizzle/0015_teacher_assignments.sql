ALTER TABLE "school_sections" ADD CONSTRAINT "school_sections_tenant_id_pair_branch_key" UNIQUE("tenant_id","id","branch_program_id","branch_id");--> statement-breakpoint
CREATE TABLE "staff_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"created_by_user_id" uuid NOT NULL,
	"ended_by_user_id" uuid,
	"ended_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_assignments_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "staff_assignments_dates_valid" CHECK ("staff_assignments"."starts_on" >= DATE '2000-01-01' AND ("staff_assignments"."ends_on" IS NULL OR "staff_assignments"."ends_on" >= "staff_assignments"."starts_on")),
	CONSTRAINT "staff_assignments_ended_consistent" CHECK (("staff_assignments"."ended_by_user_id" IS NULL) = ("staff_assignments"."ended_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "teacher_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"section_id" uuid,
	"batch_id" uuid,
	"course_id" uuid,
	"subject_id" uuid,
	"starts_on" date NOT NULL,
	"ends_on" date,
	"created_by_user_id" uuid NOT NULL,
	"ended_by_user_id" uuid,
	"ended_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "teacher_assignments_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "teacher_assignments_kind_valid" CHECK ("teacher_assignments"."kind" IN ('class_teacher', 'subject_teacher')),
	CONSTRAINT "teacher_assignments_one_target" CHECK (("teacher_assignments"."section_id" IS NULL) <> ("teacher_assignments"."batch_id" IS NULL) AND ("teacher_assignments"."batch_id" IS NULL) = ("teacher_assignments"."course_id" IS NULL)),
	CONSTRAINT "teacher_assignments_kind_shape" CHECK (("teacher_assignments"."kind" = 'class_teacher' AND "teacher_assignments"."section_id" IS NOT NULL AND "teacher_assignments"."subject_id" IS NULL)
          OR ("teacher_assignments"."kind" = 'subject_teacher' AND "teacher_assignments"."subject_id" IS NOT NULL)),
	CONSTRAINT "teacher_assignments_dates_valid" CHECK ("teacher_assignments"."starts_on" >= DATE '2000-01-01' AND ("teacher_assignments"."ends_on" IS NULL OR "teacher_assignments"."ends_on" >= "teacher_assignments"."starts_on")),
	CONSTRAINT "teacher_assignments_ended_consistent" CHECK (("teacher_assignments"."ended_by_user_id" IS NULL) = ("teacher_assignments"."ended_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "staff_assignments" ADD CONSTRAINT "staff_assignments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_assignments" ADD CONSTRAINT "staff_assignments_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_assignments" ADD CONSTRAINT "staff_assignments_ended_by_user_id_users_id_fk" FOREIGN KEY ("ended_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_assignments" ADD CONSTRAINT "staff_assignments_staff_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_assignments" ADD CONSTRAINT "staff_assignments_pair_fk" FOREIGN KEY ("tenant_id","branch_program_id","branch_id") REFERENCES "public"."branch_programs"("tenant_id","id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_ended_by_user_id_users_id_fk" FOREIGN KEY ("ended_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_staff_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_pair_fk" FOREIGN KEY ("tenant_id","branch_program_id","branch_id") REFERENCES "public"."branch_programs"("tenant_id","id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_section_fk" FOREIGN KEY ("tenant_id","section_id","branch_program_id","branch_id") REFERENCES "public"."school_sections"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_batch_fk" FOREIGN KEY ("tenant_id","batch_id","course_id") REFERENCES "public"."coaching_batches"("tenant_id","id","course_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_course_fk" FOREIGN KEY ("tenant_id","course_id","branch_program_id","branch_id") REFERENCES "public"."coaching_courses"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_assignments" ADD CONSTRAINT "teacher_assignments_subject_fk" FOREIGN KEY ("tenant_id","subject_id","branch_program_id") REFERENCES "public"."subjects"("tenant_id","id","branch_program_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "staff_assignments_open_key" ON "staff_assignments" USING btree ("tenant_id","staff_id","branch_program_id") WHERE "staff_assignments"."ends_on" IS NULL;--> statement-breakpoint
CREATE INDEX "staff_assignments_staff_idx" ON "staff_assignments" USING btree ("tenant_id","staff_id");--> statement-breakpoint
CREATE UNIQUE INDEX "teacher_assignments_one_class_teacher_key" ON "teacher_assignments" USING btree ("tenant_id","section_id") WHERE "teacher_assignments"."kind" = 'class_teacher' AND "teacher_assignments"."ends_on" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "teacher_assignments_open_section_subject_key" ON "teacher_assignments" USING btree ("tenant_id","staff_id","section_id","subject_id") WHERE "teacher_assignments"."kind" = 'subject_teacher' AND "teacher_assignments"."section_id" IS NOT NULL AND "teacher_assignments"."ends_on" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "teacher_assignments_open_batch_subject_key" ON "teacher_assignments" USING btree ("tenant_id","staff_id","batch_id","subject_id") WHERE "teacher_assignments"."batch_id" IS NOT NULL AND "teacher_assignments"."ends_on" IS NULL;--> statement-breakpoint
CREATE INDEX "teacher_assignments_staff_idx" ON "teacher_assignments" USING btree ("tenant_id","staff_id");--> statement-breakpoint
CREATE INDEX "teacher_assignments_section_idx" ON "teacher_assignments" USING btree ("tenant_id","section_id");--> statement-breakpoint
CREATE INDEX "teacher_assignments_batch_idx" ON "teacher_assignments" USING btree ("tenant_id","batch_id");--> statement-breakpoint

--> statement-breakpoint
CREATE FUNCTION staff_assignments_update_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'an ended staff assignment is history and cannot change'
      USING ERRCODE = 'check_violation',
      CONSTRAINT = 'staff_assignments_history_frozen';
  END IF;
  IF NEW.ended_at IS NULL
     OR NEW.ended_by_user_id IS NULL
     OR NEW.ends_on IS NULL
     OR (OLD.ends_on IS NOT NULL AND NEW.ends_on > OLD.ends_on)
     OR NEW.id IS DISTINCT FROM OLD.id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.staff_id IS DISTINCT FROM OLD.staff_id
     OR NEW.branch_program_id IS DISTINCT FROM OLD.branch_program_id
     OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
     OR NEW.starts_on IS DISTINCT FROM OLD.starts_on
     OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'the only change allowed on a staff assignment is ending it (on or before its planned last day)'
      USING ERRCODE = 'check_violation',
      CONSTRAINT = 'staff_assignments_end_only';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER staff_assignments_update_guard
  BEFORE UPDATE ON staff_assignments
  FOR EACH ROW EXECUTE FUNCTION staff_assignments_update_guard();
--> statement-breakpoint
CREATE FUNCTION staff_assignments_no_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'staff assignments are kept as history and cannot be deleted'
    USING ERRCODE = 'check_violation',
    CONSTRAINT = 'staff_assignments_no_delete';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER staff_assignments_no_delete
  BEFORE DELETE ON staff_assignments
  FOR EACH ROW EXECUTE FUNCTION staff_assignments_no_delete();
--> statement-breakpoint
CREATE FUNCTION teacher_assignments_update_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'an ended teacher assignment is history and cannot change'
      USING ERRCODE = 'check_violation',
      CONSTRAINT = 'teacher_assignments_history_frozen';
  END IF;
  IF NEW.ended_at IS NULL
     OR NEW.ended_by_user_id IS NULL
     OR NEW.ends_on IS NULL
     OR (OLD.ends_on IS NOT NULL AND NEW.ends_on > OLD.ends_on)
     OR NEW.id IS DISTINCT FROM OLD.id
     OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.staff_id IS DISTINCT FROM OLD.staff_id
     OR NEW.branch_program_id IS DISTINCT FROM OLD.branch_program_id
     OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
     OR NEW.starts_on IS DISTINCT FROM OLD.starts_on
     OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.section_id IS DISTINCT FROM OLD.section_id
     OR NEW.batch_id IS DISTINCT FROM OLD.batch_id
     OR NEW.course_id IS DISTINCT FROM OLD.course_id
     OR NEW.subject_id IS DISTINCT FROM OLD.subject_id THEN
    RAISE EXCEPTION 'the only change allowed on a teacher assignment is ending it (on or before its planned last day)'
      USING ERRCODE = 'check_violation',
      CONSTRAINT = 'teacher_assignments_end_only';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER teacher_assignments_update_guard
  BEFORE UPDATE ON teacher_assignments
  FOR EACH ROW EXECUTE FUNCTION teacher_assignments_update_guard();
--> statement-breakpoint
CREATE FUNCTION teacher_assignments_no_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'teacher assignments are kept as history and cannot be deleted'
    USING ERRCODE = 'check_violation',
    CONSTRAINT = 'teacher_assignments_no_delete';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER teacher_assignments_no_delete
  BEFORE DELETE ON teacher_assignments
  FOR EACH ROW EXECUTE FUNCTION teacher_assignments_no_delete();
