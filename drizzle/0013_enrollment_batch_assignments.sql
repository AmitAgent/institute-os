CREATE TABLE "enrollment_batch_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"assigned_by_user_id" uuid NOT NULL,
	"started_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp (3) with time zone,
	"ended_by_user_id" uuid,
	"end_reason" text,
	CONSTRAINT "enrollment_batch_assignments_end_reason_valid" CHECK ("enrollment_batch_assignments"."end_reason" IS NULL OR "enrollment_batch_assignments"."end_reason" IN ('ended', 'moved')),
	CONSTRAINT "enrollment_batch_assignments_ended_consistent" CHECK (("enrollment_batch_assignments"."ended_at" IS NULL
        AND "enrollment_batch_assignments"."ended_by_user_id" IS NULL
        AND "enrollment_batch_assignments"."end_reason" IS NULL)
        OR ("enrollment_batch_assignments"."ended_at" IS NOT NULL
        AND "enrollment_batch_assignments"."ended_by_user_id" IS NOT NULL
        AND "enrollment_batch_assignments"."end_reason" IS NOT NULL)),
	CONSTRAINT "enrollment_batch_assignments_ended_order" CHECK ("enrollment_batch_assignments"."ended_at" IS NULL OR "enrollment_batch_assignments"."ended_at" >= "enrollment_batch_assignments"."started_at")
);--> statement-breakpoint
ALTER TABLE "coaching_batches" ADD CONSTRAINT "coaching_batches_tenant_id_id_course_key" UNIQUE("tenant_id","id","course_id");--> statement-breakpoint
ALTER TABLE "coaching_courses" ADD CONSTRAINT "coaching_courses_tenant_id_id_pair_branch_key" UNIQUE("tenant_id","id","branch_program_id","branch_id");--> statement-breakpoint
ALTER TABLE "enrollment_batch_assignments" ADD CONSTRAINT "enrollment_batch_assignments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollment_batch_assignments" ADD CONSTRAINT "enrollment_batch_assignments_assigned_by_user_id_users_id_fk" FOREIGN KEY ("assigned_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollment_batch_assignments" ADD CONSTRAINT "enrollment_batch_assignments_ended_by_user_id_users_id_fk" FOREIGN KEY ("ended_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollment_batch_assignments" ADD CONSTRAINT "enrollment_batch_assignments_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id","branch_program_id","branch_id") REFERENCES "public"."student_enrollments"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollment_batch_assignments" ADD CONSTRAINT "enrollment_batch_assignments_batch_fk" FOREIGN KEY ("tenant_id","batch_id","course_id") REFERENCES "public"."coaching_batches"("tenant_id","id","course_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "enrollment_batch_assignments" ADD CONSTRAINT "enrollment_batch_assignments_course_fk" FOREIGN KEY ("tenant_id","course_id","branch_program_id","branch_id") REFERENCES "public"."coaching_courses"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "enrollment_batch_assignments_open_key" ON "enrollment_batch_assignments" USING btree ("tenant_id","enrollment_id","batch_id") WHERE "enrollment_batch_assignments"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "enrollment_batch_assignments_batch_open_idx" ON "enrollment_batch_assignments" USING btree ("tenant_id","batch_id") WHERE "enrollment_batch_assignments"."ended_at" IS NULL;--> statement-breakpoint
CREATE INDEX "enrollment_batch_assignments_enrollment_idx" ON "enrollment_batch_assignments" USING btree ("tenant_id","enrollment_id");
--> statement-breakpoint
CREATE FUNCTION enrollment_batch_assignments_insert_guard() RETURNS trigger AS $$
DECLARE
  enrollment_status text;
  batch_archived timestamptz;
BEGIN
  IF NEW.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'a new batch assignment cannot start already ended'
      USING ERRCODE = 'check_violation',
      CONSTRAINT = 'enrollment_batch_assignments_new_open';
  END IF;
  SELECT e.status INTO enrollment_status
    FROM student_enrollments e
    WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.enrollment_id
    FOR SHARE;
  IF enrollment_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'only active enrollments can be assigned to a batch'
      USING ERRCODE = 'check_violation',
      CONSTRAINT = 'enrollment_batch_assignments_enrollment_active';
  END IF;
  SELECT b.archived_at INTO batch_archived
    FROM coaching_batches b
    WHERE b.tenant_id = NEW.tenant_id AND b.id = NEW.batch_id
    FOR SHARE;
  IF batch_archived IS NOT NULL THEN
    RAISE EXCEPTION 'an archived batch cannot receive new assignments'
      USING ERRCODE = 'check_violation',
      CONSTRAINT = 'enrollment_batch_assignments_batch_not_archived';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER enrollment_batch_assignments_insert_guard
  BEFORE INSERT ON enrollment_batch_assignments
  FOR EACH ROW EXECUTE FUNCTION enrollment_batch_assignments_insert_guard();
--> statement-breakpoint
CREATE FUNCTION enrollment_batch_assignments_update_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'an ended batch assignment is history and cannot change'
      USING ERRCODE = 'check_violation',
      CONSTRAINT = 'enrollment_batch_assignments_history_frozen';
  END IF;
  IF NEW.ended_at IS NULL
     OR NEW.id <> OLD.id
     OR NEW.tenant_id <> OLD.tenant_id
     OR NEW.enrollment_id <> OLD.enrollment_id
     OR NEW.batch_id <> OLD.batch_id
     OR NEW.course_id <> OLD.course_id
     OR NEW.branch_program_id <> OLD.branch_program_id
     OR NEW.branch_id <> OLD.branch_id
     OR NEW.assigned_by_user_id <> OLD.assigned_by_user_id
     OR NEW.started_at <> OLD.started_at THEN
    RAISE EXCEPTION 'the only change allowed on a batch assignment is ending it'
      USING ERRCODE = 'check_violation',
      CONSTRAINT = 'enrollment_batch_assignments_end_only';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER enrollment_batch_assignments_update_guard
  BEFORE UPDATE ON enrollment_batch_assignments
  FOR EACH ROW EXECUTE FUNCTION enrollment_batch_assignments_update_guard();
--> statement-breakpoint
CREATE FUNCTION enrollment_batch_assignments_no_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'batch assignments are kept as history and cannot be deleted'
    USING ERRCODE = 'check_violation',
    CONSTRAINT = 'enrollment_batch_assignments_no_delete';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER enrollment_batch_assignments_no_delete
  BEFORE DELETE ON enrollment_batch_assignments
  FOR EACH ROW EXECUTE FUNCTION enrollment_batch_assignments_no_delete();
