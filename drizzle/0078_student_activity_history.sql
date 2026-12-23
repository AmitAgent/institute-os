CREATE TABLE "student_activity_record_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"changed_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_activity_record_versions_key" UNIQUE("tenant_id","record_id","version")
);
--> statement-breakpoint
CREATE TABLE "student_activity_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"learning_item_id" uuid,
	"lesson_record_id" uuid,
	"subject_id" uuid,
	"title" text DEFAULT '' NOT NULL,
	"assigned_on" date NOT NULL,
	"status" text NOT NULL,
	"source" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"teacher_comment" text DEFAULT '' NOT NULL,
	"internal_note" text DEFAULT '' NOT NULL,
	"excused_reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"change_reason" text,
	"status_changed_by_user_id" uuid NOT NULL,
	"status_changed_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_activity_records_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "student_activity_records_kind_valid" CHECK ("student_activity_records"."kind" IN ('class_activity', 'homework', 'reading', 'project')),
	CONSTRAINT "student_activity_records_status_valid" CHECK ("student_activity_records"."status" IN ('pending', 'submitted', 'reviewed', 'excused', 'not_attempted', 'demonstrated_difficulty')),
	CONSTRAINT "student_activity_records_source_valid" CHECK ("student_activity_records"."source" IN ('student_submitted', 'guardian_submitted', 'teacher_entered_paper', 'teacher_observation', 'automatically_checked')),
	CONSTRAINT "student_activity_records_reference_valid" CHECK (("student_activity_records"."kind" = 'homework') = ("student_activity_records"."learning_item_id" IS NOT NULL)
        AND ("student_activity_records"."kind" = 'homework' OR (btrim("student_activity_records"."title") <> '' AND char_length("student_activity_records"."title") <= 200))),
	CONSTRAINT "student_activity_records_text_valid" CHECK (char_length("student_activity_records"."note") <= 500 AND char_length("student_activity_records"."teacher_comment") <= 500 AND char_length("student_activity_records"."internal_note") <= 500),
	CONSTRAINT "student_activity_records_excused_needs_reason" CHECK (("student_activity_records"."status" = 'excused') = ("student_activity_records"."excused_reason" IS NOT NULL)
        AND ("student_activity_records"."excused_reason" IS NULL OR (btrim("student_activity_records"."excused_reason") <> '' AND char_length("student_activity_records"."excused_reason") <= 200))),
	CONSTRAINT "student_activity_records_family_source" CHECK ("student_activity_records"."source" NOT IN ('student_submitted', 'guardian_submitted') OR "student_activity_records"."status" = 'submitted' OR "student_activity_records"."version" > 1),
	CONSTRAINT "student_activity_records_change_reason_length" CHECK ("student_activity_records"."change_reason" IS NULL OR char_length("student_activity_records"."change_reason") <= 300)
);
--> statement-breakpoint
ALTER TABLE "teacher_observations" ADD COLUMN "context" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "teacher_observations" ADD COLUMN "corrects_observation_id" uuid;--> statement-breakpoint
ALTER TABLE "student_activity_record_versions" ADD CONSTRAINT "student_activity_record_versions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_activity_record_versions" ADD CONSTRAINT "student_activity_record_versions_changed_by_user_id_users_id_fk" FOREIGN KEY ("changed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_activity_record_versions" ADD CONSTRAINT "student_activity_record_versions_record_fk" FOREIGN KEY ("tenant_id","record_id") REFERENCES "public"."student_activity_records"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_activity_records" ADD CONSTRAINT "student_activity_records_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_activity_records" ADD CONSTRAINT "student_activity_records_status_changed_by_user_id_users_id_fk" FOREIGN KEY ("status_changed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_activity_records" ADD CONSTRAINT "student_activity_records_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_activity_records" ADD CONSTRAINT "student_activity_records_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id") REFERENCES "public"."student_enrollments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_activity_records" ADD CONSTRAINT "student_activity_records_item_fk" FOREIGN KEY ("tenant_id","learning_item_id") REFERENCES "public"."learning_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_activity_records" ADD CONSTRAINT "student_activity_records_lesson_fk" FOREIGN KEY ("tenant_id","lesson_record_id") REFERENCES "public"."lesson_records"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_activity_records" ADD CONSTRAINT "student_activity_records_subject_fk" FOREIGN KEY ("tenant_id","subject_id") REFERENCES "public"."subjects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "student_activity_records_item_key" ON "student_activity_records" USING btree ("tenant_id","enrollment_id","learning_item_id") WHERE "student_activity_records"."learning_item_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "student_activity_records_enrollment_idx" ON "student_activity_records" USING btree ("tenant_id","enrollment_id","assigned_on");--> statement-breakpoint
ALTER TABLE "teacher_observations" ADD CONSTRAINT "teacher_observations_corrects_fk" FOREIGN KEY ("tenant_id","corrects_observation_id") REFERENCES "public"."teacher_observations"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_observations" ADD CONSTRAINT "teacher_observations_context_valid" CHECK (char_length("teacher_observations"."context") <= 200);--> statement-breakpoint
-- Phase 69 (ADR-0074): hand-written rules below.
CREATE TRIGGER student_activity_records_set_updated_at BEFORE UPDATE ON student_activity_records FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- A record is about one student's one piece of work: that never changes. Every change raises the version and keeps
-- the earlier one in student_activity_record_versions. Nothing is deleted.
CREATE FUNCTION student_activity_records_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'activity records are kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'student_activity_records_kept';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.version <> 1 THEN
      RAISE EXCEPTION 'a new record starts at version 1'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'student_activity_records_version_start';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM student_enrollments e WHERE e.tenant_id = NEW.tenant_id AND e.id = NEW.enrollment_id
      AND e.student_id = NEW.student_id) THEN
      RAISE EXCEPTION 'the enrollment belongs to another student'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'student_activity_records_student_mismatch';
    END IF;
    IF NEW.learning_item_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM learning_items i
      WHERE i.tenant_id = NEW.tenant_id AND i.id = NEW.learning_item_id AND i.kind = 'homework' AND i.status = 'published') THEN
      RAISE EXCEPTION 'only published homework has records'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'student_activity_records_item_published';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.tenant_id, NEW.student_id, NEW.enrollment_id, NEW.kind, NEW.learning_item_id, NEW.lesson_record_id,
      NEW.assigned_on, NEW.created_at)
    IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.student_id, OLD.enrollment_id, OLD.kind, OLD.learning_item_id,
      OLD.lesson_record_id, OLD.assigned_on, OLD.created_at) THEN
    RAISE EXCEPTION 'a record stays about the same student and the same work'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'student_activity_records_identity_frozen';
  END IF;
  IF NEW.version <> OLD.version + 1 THEN
    RAISE EXCEPTION 'each change raises the version by one'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'student_activity_records_version_step';
  END IF;
  INSERT INTO student_activity_record_versions (tenant_id, record_id, version, snapshot, changed_by_user_id)
  VALUES (OLD.tenant_id, OLD.id, OLD.version, to_jsonb(OLD) - ARRAY['created_at', 'updated_at'], NEW.status_changed_by_user_id);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER student_activity_records_guard BEFORE INSERT OR UPDATE OR DELETE ON student_activity_records FOR EACH ROW EXECUTE FUNCTION student_activity_records_guard();
--> statement-breakpoint
CREATE FUNCTION student_activity_record_versions_guard() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'earlier versions are only ever added'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'student_activity_record_versions_append_only';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER student_activity_record_versions_guard BEFORE UPDATE OR DELETE ON student_activity_record_versions FOR EACH ROW EXECUTE FUNCTION student_activity_record_versions_guard();
--> statement-breakpoint
-- A correction points at an observation of the same student.
CREATE FUNCTION teacher_observations_correction_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.corrects_observation_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM teacher_observations o
    WHERE o.tenant_id = NEW.tenant_id AND o.id = NEW.corrects_observation_id AND o.student_id = NEW.student_id) THEN
    RAISE EXCEPTION 'a correction is about the same student'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'teacher_observations_correction_same_student';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER teacher_observations_correction_guard BEFORE INSERT ON teacher_observations FOR EACH ROW EXECUTE FUNCTION teacher_observations_correction_guard();
