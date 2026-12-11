CREATE TABLE "attendance_corrections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"previous_status" text NOT NULL,
	"new_status" text NOT NULL,
	"reason" text NOT NULL,
	"corrected_by_user_id" uuid NOT NULL,
	"corrected_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_corrections_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "attendance_corrections_statuses_valid" CHECK ("attendance_corrections"."previous_status" IN ('present', 'absent', 'late', 'leave') AND "attendance_corrections"."new_status" IN ('present', 'absent', 'late', 'leave') AND "attendance_corrections"."previous_status" <> "attendance_corrections"."new_status"),
	CONSTRAINT "attendance_corrections_reason_valid" CHECK (btrim("attendance_corrections"."reason") <> '' AND char_length(btrim("attendance_corrections"."reason")) BETWEEN 3 AND 300)
);
--> statement-breakpoint
CREATE TABLE "attendance_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"status" text NOT NULL,
	"marked_by_user_id" uuid NOT NULL,
	"marked_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"correction_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_records_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "attendance_records_tenant_id_session_key" UNIQUE("tenant_id","id","session_id"),
	CONSTRAINT "attendance_records_session_enrollment_key" UNIQUE("tenant_id","session_id","enrollment_id"),
	CONSTRAINT "attendance_records_status_valid" CHECK ("attendance_records"."status" IN ('present', 'absent', 'late', 'leave'))
);
--> statement-breakpoint
CREATE TABLE "attendance_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"section_id" uuid,
	"batch_id" uuid,
	"course_id" uuid,
	"session_date" date NOT NULL,
	"session_label" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"submitted_by_user_id" uuid,
	"submitted_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_sessions_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "attendance_sessions_tenant_id_pair_branch_key" UNIQUE("tenant_id","id","branch_program_id","branch_id"),
	CONSTRAINT "attendance_sessions_one_group" CHECK (("attendance_sessions"."section_id" IS NULL) <> ("attendance_sessions"."batch_id" IS NULL) AND ("attendance_sessions"."batch_id" IS NULL) = ("attendance_sessions"."course_id" IS NULL)),
	CONSTRAINT "attendance_sessions_label_valid" CHECK ("attendance_sessions"."session_label" = btrim("attendance_sessions"."session_label") AND char_length("attendance_sessions"."session_label") BETWEEN 1 AND 40),
	CONSTRAINT "attendance_sessions_date_valid" CHECK ("attendance_sessions"."session_date" >= DATE '2000-01-01'),
	CONSTRAINT "attendance_sessions_status_valid" CHECK ("attendance_sessions"."status" IN ('draft', 'submitted')),
	CONSTRAINT "attendance_sessions_submitted_consistent" CHECK (("attendance_sessions"."status" = 'submitted') = ("attendance_sessions"."submitted_by_user_id" IS NOT NULL)
          AND ("attendance_sessions"."submitted_by_user_id" IS NULL) = ("attendance_sessions"."submitted_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_corrected_by_user_id_users_id_fk" FOREIGN KEY ("corrected_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_record_fk" FOREIGN KEY ("tenant_id","record_id","session_id") REFERENCES "public"."attendance_records"("tenant_id","id","session_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_marked_by_user_id_users_id_fk" FOREIGN KEY ("marked_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_session_fk" FOREIGN KEY ("tenant_id","session_id","branch_program_id","branch_id") REFERENCES "public"."attendance_sessions"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id","branch_program_id","branch_id") REFERENCES "public"."student_enrollments"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_submitted_by_user_id_users_id_fk" FOREIGN KEY ("submitted_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_pair_fk" FOREIGN KEY ("tenant_id","branch_program_id","branch_id") REFERENCES "public"."branch_programs"("tenant_id","id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_section_fk" FOREIGN KEY ("tenant_id","section_id","branch_program_id","branch_id") REFERENCES "public"."school_sections"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_batch_fk" FOREIGN KEY ("tenant_id","batch_id","course_id") REFERENCES "public"."coaching_batches"("tenant_id","id","course_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_course_fk" FOREIGN KEY ("tenant_id","course_id","branch_program_id","branch_id") REFERENCES "public"."coaching_courses"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attendance_corrections_record_idx" ON "attendance_corrections" USING btree ("tenant_id","record_id");--> statement-breakpoint
CREATE INDEX "attendance_corrections_session_idx" ON "attendance_corrections" USING btree ("tenant_id","session_id");--> statement-breakpoint
CREATE INDEX "attendance_records_enrollment_idx" ON "attendance_records" USING btree ("tenant_id","enrollment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_sessions_section_day_label_key" ON "attendance_sessions" USING btree ("tenant_id","section_id","session_date","session_label") WHERE "attendance_sessions"."section_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_sessions_batch_day_label_key" ON "attendance_sessions" USING btree ("tenant_id","batch_id","session_date","session_label") WHERE "attendance_sessions"."batch_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "attendance_sessions_tenant_date_idx" ON "attendance_sessions" USING btree ("tenant_id","session_date");--> statement-breakpoint
-- Phase 20A.1 (ADR-0027). Attendance is never deleted. A submitted session and its marks are frozen; the only change
-- the database accepts afterwards is a mark update that applies a matching attendance_corrections row.
-- Down path (not run automatically): drizzle/down/0026_attendance.down.sql
CREATE TRIGGER attendance_sessions_set_updated_at BEFORE UPDATE ON attendance_sessions FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER attendance_records_set_updated_at BEFORE UPDATE ON attendance_records FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE FUNCTION attendance_never_deleted() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'attendance is never deleted'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_never_deleted';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER attendance_sessions_no_delete BEFORE DELETE ON attendance_sessions FOR EACH ROW EXECUTE FUNCTION attendance_never_deleted();
--> statement-breakpoint
CREATE TRIGGER attendance_records_no_delete BEFORE DELETE ON attendance_records FOR EACH ROW EXECUTE FUNCTION attendance_never_deleted();
--> statement-breakpoint
CREATE TRIGGER attendance_corrections_no_delete BEFORE DELETE ON attendance_corrections FOR EACH ROW EXECUTE FUNCTION attendance_never_deleted();
--> statement-breakpoint
CREATE FUNCTION attendance_corrections_frozen() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'an attendance correction cannot change'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_corrections_frozen';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER attendance_corrections_no_update BEFORE UPDATE ON attendance_corrections FOR EACH ROW EXECUTE FUNCTION attendance_corrections_frozen();
--> statement-breakpoint
CREATE FUNCTION attendance_sessions_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'submitted' THEN
    RAISE EXCEPTION 'a submitted attendance session cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_sessions_submitted_frozen';
  END IF;
  IF (NEW.tenant_id, NEW.branch_program_id, NEW.branch_id, NEW.section_id, NEW.batch_id, NEW.course_id,
      NEW.session_date, NEW.session_label, NEW.created_by_user_id)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.branch_program_id, OLD.branch_id, OLD.section_id, OLD.batch_id, OLD.course_id,
      OLD.session_date, OLD.session_label, OLD.created_by_user_id) THEN
    RAISE EXCEPTION 'the group, date and label of an attendance session cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_sessions_identity_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER attendance_sessions_guard BEFORE UPDATE ON attendance_sessions FOR EACH ROW EXECUTE FUNCTION attendance_sessions_guard();
--> statement-breakpoint
CREATE FUNCTION attendance_records_guard() RETURNS trigger AS $$
DECLARE
  session_status text;
BEGIN
  -- FOR SHARE: a concurrent submit waits for this change, and this change waits for a running submit.
  SELECT s.status INTO session_status FROM attendance_sessions s
    WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.session_id FOR SHARE;
  IF TG_OP = 'INSERT' THEN
    IF session_status = 'submitted' THEN
      RAISE EXCEPTION 'a submitted attendance session takes no new marks'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_records_submitted_frozen';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.tenant_id, NEW.session_id, NEW.enrollment_id, NEW.branch_program_id, NEW.branch_id)
     IS DISTINCT FROM (OLD.tenant_id, OLD.session_id, OLD.enrollment_id, OLD.branch_program_id, OLD.branch_id) THEN
    RAISE EXCEPTION 'an attendance mark cannot move to another session or enrollment'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_records_identity_frozen';
  END IF;
  IF session_status = 'submitted' THEN
    IF NEW.correction_id IS NULL OR NEW.correction_id IS NOT DISTINCT FROM OLD.correction_id
       OR NOT EXISTS (
         SELECT 1 FROM attendance_corrections c
         WHERE c.tenant_id = NEW.tenant_id AND c.id = NEW.correction_id AND c.record_id = OLD.id
           AND c.previous_status = OLD.status AND c.new_status = NEW.status) THEN
      RAISE EXCEPTION 'a submitted attendance mark changes only through a correction'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_records_submitted_frozen';
    END IF;
  ELSIF NEW.correction_id IS DISTINCT FROM OLD.correction_id THEN
    RAISE EXCEPTION 'a draft attendance mark is not corrected'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_records_correction_on_draft';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER attendance_records_guard BEFORE INSERT OR UPDATE ON attendance_records FOR EACH ROW EXECUTE FUNCTION attendance_records_guard();
--> statement-breakpoint
CREATE FUNCTION attendance_corrections_check() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM attendance_records r
    JOIN attendance_sessions s ON s.tenant_id = r.tenant_id AND s.id = r.session_id
    WHERE r.tenant_id = NEW.tenant_id AND r.id = NEW.record_id
      AND s.status = 'submitted' AND r.status = NEW.previous_status) THEN
    RAISE EXCEPTION 'a correction applies to the current mark of a submitted session'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_corrections_target_valid';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER attendance_corrections_check BEFORE INSERT ON attendance_corrections FOR EACH ROW EXECUTE FUNCTION attendance_corrections_check();
