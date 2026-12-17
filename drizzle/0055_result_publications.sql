CREATE TABLE "result_distribution_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"examination_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"scope" jsonb NOT NULL,
	"status" text NOT NULL,
	"eligible_students" integer DEFAULT 0 NOT NULL,
	"eligible_guardians" integer DEFAULT 0 NOT NULL,
	"excluded_students" integer DEFAULT 0 NOT NULL,
	"queued_count" integer DEFAULT 0 NOT NULL,
	"skipped_count" integer DEFAULT 0 NOT NULL,
	"initiated_by_user_id" uuid NOT NULL,
	"queued_at" timestamp (3) with time zone,
	"cancelled_at" timestamp (3) with time zone,
	"cancelled_by_user_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "result_distribution_batches_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "result_distribution_batches_values_valid" CHECK ("result_distribution_batches"."mode" IN ('manual_bulk', 'automatic_on_publish')
        AND "result_distribution_batches"."status" IN ('not_started', 'preview_ready', 'queued', 'partially_sent', 'completed', 'failed', 'cancelled')
        AND least("result_distribution_batches"."eligible_students", "result_distribution_batches"."eligible_guardians", "result_distribution_batches"."excluded_students", "result_distribution_batches"."queued_count", "result_distribution_batches"."skipped_count") >= 0
        AND ("result_distribution_batches"."cancelled_at" IS NULL) = ("result_distribution_batches"."cancelled_by_user_id" IS NULL)
        AND ("result_distribution_batches"."status" <> 'cancelled' OR "result_distribution_batches"."cancelled_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "result_notification_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"publication_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"guardian_id" uuid NOT NULL,
	"event" text NOT NULL,
	"channel" text NOT NULL,
	"masked_destination" text,
	"template" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"status" text NOT NULL,
	"skip_reason" text,
	"job_id" uuid,
	"manual_retries" integer DEFAULT 0 NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "result_notification_deliveries_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "result_notification_deliveries_key" UNIQUE("tenant_id","channel","idempotency_key"),
	CONSTRAINT "result_notification_deliveries_values_valid" CHECK ("result_notification_deliveries"."event" IN ('result', 'result_corrected')
        AND "result_notification_deliveries"."channel" IN ('whatsapp', 'email')
        AND char_length("result_notification_deliveries"."idempotency_key") BETWEEN 1 AND 200
        AND "result_notification_deliveries"."template" ~ '^[a-z0-9_]{1,80}$'
        AND "result_notification_deliveries"."status" IN ('queued', 'skipped', 'cancelled')
        AND ("result_notification_deliveries"."status" = 'skipped') = ("result_notification_deliveries"."skip_reason" IS NOT NULL)
        AND ("result_notification_deliveries"."status" <> 'queued' OR "result_notification_deliveries"."job_id" IS NOT NULL)
        AND ("result_notification_deliveries"."skip_reason" IS NULL OR "result_notification_deliveries"."skip_reason" ~ '^[a-z0-9_]{1,60}$')
        AND ("result_notification_deliveries"."masked_destination" IS NULL OR char_length("result_notification_deliveries"."masked_destination") <= 80)
        AND "result_notification_deliveries"."manual_retries" BETWEEN 0 AND 3)
);
--> statement-breakpoint
CREATE TABLE "result_notify_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"program_id" uuid,
	"category" text,
	"auto_notify" boolean NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "result_notify_rules_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "result_notify_rules_scope_valid" CHECK (("result_notify_rules"."program_id" IS NOT NULL OR "result_notify_rules"."category" IS NOT NULL)
        AND ("result_notify_rules"."category" IS NULL OR "result_notify_rules"."category" ~ '^[a-z_]{1,40}$'))
);
--> statement-breakpoint
CREATE TABLE "result_publication_students" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"publication_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"subjects" jsonb NOT NULL,
	"complete" boolean NOT NULL,
	"total_obtained" numeric(8, 2),
	"total_max" numeric(8, 2),
	"percent" numeric(5, 2),
	"grade" text,
	"passed" boolean,
	"rank" integer,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "result_publication_students_key" UNIQUE("tenant_id","publication_id","enrollment_id"),
	CONSTRAINT "result_publication_students_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "result_publication_students_values_valid" CHECK (("result_publication_students"."rank" IS NULL OR "result_publication_students"."rank" >= 1)
        AND ("result_publication_students"."complete" OR ("result_publication_students"."total_obtained" IS NULL AND "result_publication_students"."percent" IS NULL AND "result_publication_students"."grade" IS NULL AND "result_publication_students"."rank" IS NULL)))
);
--> statement-breakpoint
CREATE TABLE "result_publications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"examination_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"section_id" uuid,
	"batch_id" uuid,
	"version" integer NOT NULL,
	"status" text NOT NULL,
	"papers" jsonb NOT NULL,
	"pass_percent" numeric(5, 2) NOT NULL,
	"student_count" integer NOT NULL,
	"reason" text,
	"published_by_user_id" uuid NOT NULL,
	"published_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"superseded_at" timestamp (3) with time zone,
	"withdrawn_by_user_id" uuid,
	"withdrawn_at" timestamp (3) with time zone,
	"withdraw_reason" text,
	"auto_distribution" text DEFAULT 'off' NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "result_publications_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "result_publications_group_valid" CHECK (("result_publications"."section_id" IS NULL) <> ("result_publications"."batch_id" IS NULL)),
	CONSTRAINT "result_publications_values_valid" CHECK ("result_publications"."version" >= 1 AND "result_publications"."student_count" >= 0
        AND "result_publications"."status" IN ('published', 'corrected', 'superseded', 'withdrawn')
        AND "result_publications"."auto_distribution" IN ('off', 'pending', 'queued', 'failed')
        AND ("result_publications"."status" <> 'corrected' OR "result_publications"."version" > 1)
        AND ("result_publications"."version" = 1 OR char_length(btrim(coalesce("result_publications"."reason", ''))) BETWEEN 3 AND 300)
        AND ("result_publications"."superseded_at" IS NOT NULL) = ("result_publications"."status" = 'superseded')
        AND (("result_publications"."status" = 'withdrawn') = ("result_publications"."withdrawn_at" IS NOT NULL))
        AND ("result_publications"."withdrawn_at" IS NULL) = ("result_publications"."withdrawn_by_user_id" IS NULL)
        AND ("result_publications"."withdrawn_at" IS NULL OR char_length(btrim(coalesce("result_publications"."withdraw_reason", ''))) BETWEEN 3 AND 300))
);
--> statement-breakpoint
CREATE TABLE "result_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"show_ranks" boolean DEFAULT false NOT NULL,
	"auto_notify_guardians_on_result_publish" boolean DEFAULT false NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "message_templates" DROP CONSTRAINT "message_templates_event_valid";--> statement-breakpoint
ALTER TABLE "notification_event_channels" DROP CONSTRAINT "notification_event_channels_event_valid";--> statement-breakpoint
ALTER TABLE "notification_jobs" DROP CONSTRAINT "notification_jobs_event_valid";--> statement-breakpoint
ALTER TABLE "result_distribution_batches" ADD CONSTRAINT "result_distribution_batches_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_distribution_batches" ADD CONSTRAINT "result_distribution_batches_initiated_by_user_id_users_id_fk" FOREIGN KEY ("initiated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_distribution_batches" ADD CONSTRAINT "result_distribution_batches_cancelled_by_user_id_users_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_distribution_batches" ADD CONSTRAINT "result_distribution_batches_examination_fk" FOREIGN KEY ("tenant_id","examination_id","branch_program_id","branch_id") REFERENCES "public"."examinations"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_notification_deliveries" ADD CONSTRAINT "result_notification_deliveries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_notification_deliveries" ADD CONSTRAINT "result_notification_deliveries_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_notification_deliveries" ADD CONSTRAINT "result_notification_deliveries_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."result_distribution_batches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_notification_deliveries" ADD CONSTRAINT "result_notification_deliveries_publication_fk" FOREIGN KEY ("tenant_id","publication_id") REFERENCES "public"."result_publications"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_notification_deliveries" ADD CONSTRAINT "result_notification_deliveries_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_notification_deliveries" ADD CONSTRAINT "result_notification_deliveries_guardian_fk" FOREIGN KEY ("tenant_id","guardian_id") REFERENCES "public"."guardians"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_notification_deliveries" ADD CONSTRAINT "result_notification_deliveries_job_fk" FOREIGN KEY ("tenant_id","job_id") REFERENCES "public"."notification_jobs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_notify_rules" ADD CONSTRAINT "result_notify_rules_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_notify_rules" ADD CONSTRAINT "result_notify_rules_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_notify_rules" ADD CONSTRAINT "result_notify_rules_program_fk" FOREIGN KEY ("tenant_id","program_id") REFERENCES "public"."programs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_publication_students" ADD CONSTRAINT "result_publication_students_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_publication_students" ADD CONSTRAINT "result_publication_students_publication_fk" FOREIGN KEY ("tenant_id","publication_id") REFERENCES "public"."result_publications"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_publication_students" ADD CONSTRAINT "result_publication_students_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id") REFERENCES "public"."student_enrollments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_publication_students" ADD CONSTRAINT "result_publication_students_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_publications" ADD CONSTRAINT "result_publications_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_publications" ADD CONSTRAINT "result_publications_published_by_user_id_users_id_fk" FOREIGN KEY ("published_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_publications" ADD CONSTRAINT "result_publications_withdrawn_by_user_id_users_id_fk" FOREIGN KEY ("withdrawn_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_publications" ADD CONSTRAINT "result_publications_examination_fk" FOREIGN KEY ("tenant_id","examination_id","branch_program_id","branch_id") REFERENCES "public"."examinations"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_publications" ADD CONSTRAINT "result_publications_section_fk" FOREIGN KEY ("tenant_id","section_id","branch_program_id","branch_id") REFERENCES "public"."school_sections"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_publications" ADD CONSTRAINT "result_publications_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."coaching_batches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_settings" ADD CONSTRAINT "result_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "result_settings" ADD CONSTRAINT "result_settings_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "result_distribution_batches_exam_idx" ON "result_distribution_batches" USING btree ("tenant_id","examination_id");--> statement-breakpoint
CREATE INDEX "result_notification_deliveries_batch_idx" ON "result_notification_deliveries" USING btree ("tenant_id","batch_id");--> statement-breakpoint
CREATE INDEX "result_notification_deliveries_publication_idx" ON "result_notification_deliveries" USING btree ("tenant_id","publication_id");--> statement-breakpoint
CREATE UNIQUE INDEX "result_notify_rules_scope_key" ON "result_notify_rules" USING btree ("tenant_id",coalesce("program_id", '00000000-0000-0000-0000-000000000000'::uuid),coalesce("category", ''));--> statement-breakpoint
CREATE INDEX "result_publication_students_student_idx" ON "result_publication_students" USING btree ("tenant_id","student_id");--> statement-breakpoint
CREATE UNIQUE INDEX "result_publications_section_version_key" ON "result_publications" USING btree ("tenant_id","examination_id","section_id","version") WHERE "result_publications"."section_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "result_publications_batch_version_key" ON "result_publications" USING btree ("tenant_id","examination_id","batch_id","version") WHERE "result_publications"."batch_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "result_publications_section_current_key" ON "result_publications" USING btree ("tenant_id","examination_id","section_id") WHERE "result_publications"."section_id" IS NOT NULL AND "result_publications"."status" IN ('published', 'corrected');--> statement-breakpoint
CREATE UNIQUE INDEX "result_publications_batch_current_key" ON "result_publications" USING btree ("tenant_id","examination_id","batch_id") WHERE "result_publications"."batch_id" IS NOT NULL AND "result_publications"."status" IN ('published', 'corrected');--> statement-breakpoint
CREATE INDEX "result_publications_exam_idx" ON "result_publications" USING btree ("tenant_id","examination_id");--> statement-breakpoint
CREATE INDEX "result_publications_auto_idx" ON "result_publications" USING btree ("auto_distribution") WHERE "result_publications"."auto_distribution" = 'pending';--> statement-breakpoint
ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_event_valid" CHECK ("message_templates"."event" IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder', 'result', 'result_corrected'));--> statement-breakpoint
ALTER TABLE "notification_event_channels" ADD CONSTRAINT "notification_event_channels_event_valid" CHECK ("notification_event_channels"."event" IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder', 'result', 'result_corrected'));--> statement-breakpoint
ALTER TABLE "notification_jobs" ADD CONSTRAINT "notification_jobs_event_valid" CHECK ("notification_jobs"."event" IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder', 'result', 'result_corrected'));--> statement-breakpoint
-- Phase 40 (ADR-0048). Result publications are versions: a version is never changed except its status moving forward
-- (published/corrected -> superseded or withdrawn) and its automatic-distribution flag. Nothing here is ever deleted.
-- Down path (not run automatically): drizzle/down/0055_result_publications.down.sql
CREATE FUNCTION results_never_deleted() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'result records are kept, never deleted'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'results_never_deleted';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE FUNCTION result_publications_guard() RETURNS trigger AS $$
BEGIN
  IF (NEW.tenant_id, NEW.examination_id, NEW.branch_program_id, NEW.branch_id, NEW.section_id, NEW.batch_id,
      NEW.version, NEW.papers, NEW.pass_percent, NEW.student_count, NEW.reason, NEW.published_by_user_id,
      NEW.published_at, NEW.created_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.examination_id, OLD.branch_program_id, OLD.branch_id, OLD.section_id, OLD.batch_id,
      OLD.version, OLD.papers, OLD.pass_percent, OLD.student_count, OLD.reason, OLD.published_by_user_id,
      OLD.published_at, OLD.created_at) THEN
    RAISE EXCEPTION 'a published result version never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'result_publications_frozen';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status IN ('published', 'corrected') AND NEW.status IN ('superseded', 'withdrawn')) THEN
    RAISE EXCEPTION 'a result version only moves from current to superseded or withdrawn'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'result_publications_status_order';
  END IF;
  IF OLD.withdrawn_at IS NOT NULL AND (NEW.withdrawn_at, NEW.withdrawn_by_user_id, NEW.withdraw_reason)
     IS DISTINCT FROM (OLD.withdrawn_at, OLD.withdrawn_by_user_id, OLD.withdraw_reason) THEN
    RAISE EXCEPTION 'a withdrawal is recorded once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'result_publications_status_order';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER result_publications_guard BEFORE UPDATE ON result_publications FOR EACH ROW EXECUTE FUNCTION result_publications_guard();
--> statement-breakpoint
CREATE TRIGGER result_publications_set_updated_at BEFORE UPDATE ON result_publications FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER result_publications_no_delete BEFORE DELETE ON result_publications FOR EACH ROW EXECUTE FUNCTION results_never_deleted();
--> statement-breakpoint
CREATE FUNCTION result_publication_students_frozen() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'a published student result never changes'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'result_publication_students_frozen';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER result_publication_students_frozen BEFORE UPDATE OR DELETE ON result_publication_students FOR EACH ROW EXECUTE FUNCTION result_publication_students_frozen();
--> statement-breakpoint
CREATE TRIGGER result_distribution_batches_set_updated_at BEFORE UPDATE ON result_distribution_batches FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER result_distribution_batches_no_delete BEFORE DELETE ON result_distribution_batches FOR EACH ROW EXECUTE FUNCTION results_never_deleted();
--> statement-breakpoint
CREATE FUNCTION result_distribution_batches_guard() RETURNS trigger AS $$
BEGIN
  IF (NEW.tenant_id, NEW.examination_id, NEW.branch_program_id, NEW.branch_id, NEW.mode, NEW.initiated_by_user_id,
      NEW.created_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.examination_id, OLD.branch_program_id, OLD.branch_id, OLD.mode, OLD.initiated_by_user_id,
      OLD.created_at)
     OR (OLD.status <> 'preview_ready' AND NEW.scope IS DISTINCT FROM OLD.scope) THEN
    RAISE EXCEPTION 'a distribution keeps its examination, mode, scope and initiator'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'result_distribution_batches_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER result_distribution_batches_guard BEFORE UPDATE ON result_distribution_batches FOR EACH ROW EXECUTE FUNCTION result_distribution_batches_guard();
--> statement-breakpoint
CREATE TRIGGER result_notification_deliveries_set_updated_at BEFORE UPDATE ON result_notification_deliveries FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER result_notification_deliveries_no_delete BEFORE DELETE ON result_notification_deliveries FOR EACH ROW EXECUTE FUNCTION results_never_deleted();
--> statement-breakpoint
CREATE FUNCTION result_notification_deliveries_guard() RETURNS trigger AS $$
BEGIN
  -- Only the outcome moves (a new job on a resend or retry, a cancel); who, what and which version never change.
  IF (NEW.tenant_id, NEW.batch_id, NEW.publication_id, NEW.enrollment_id, NEW.student_id, NEW.guardian_id, NEW.event,
      NEW.channel, NEW.template, NEW.idempotency_key, NEW.created_by_user_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.batch_id, OLD.publication_id, OLD.enrollment_id, OLD.student_id, OLD.guardian_id, OLD.event,
      OLD.channel, OLD.template, OLD.idempotency_key, OLD.created_by_user_id, OLD.created_at)
     OR NEW.manual_retries < OLD.manual_retries THEN
    RAISE EXCEPTION 'a result notification keeps its student, guardian, version and key'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'result_notification_deliveries_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER result_notification_deliveries_guard BEFORE UPDATE ON result_notification_deliveries FOR EACH ROW EXECUTE FUNCTION result_notification_deliveries_guard();
--> statement-breakpoint
CREATE TRIGGER result_settings_set_updated_at BEFORE UPDATE ON result_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER result_notify_rules_set_updated_at BEFORE UPDATE ON result_notify_rules FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE FUNCTION result_publications_insert_guard() RETURNS trigger AS $$
BEGIN
  -- Draft, submitted or approved-but-unpublished marks are never released to parents.
  IF NOT EXISTS (
       SELECT 1 FROM mark_sheets ms JOIN examination_subjects p ON p.tenant_id = ms.tenant_id AND p.id = ms.examination_subject_id
       WHERE ms.tenant_id = NEW.tenant_id AND p.examination_id = NEW.examination_id
         AND ms.section_id IS NOT DISTINCT FROM NEW.section_id AND ms.batch_id IS NOT DISTINCT FROM NEW.batch_id)
     OR EXISTS (
       SELECT 1 FROM mark_sheets ms JOIN examination_subjects p ON p.tenant_id = ms.tenant_id AND p.id = ms.examination_subject_id
       WHERE ms.tenant_id = NEW.tenant_id AND p.examination_id = NEW.examination_id
         AND ms.section_id IS NOT DISTINCT FROM NEW.section_id AND ms.batch_id IS NOT DISTINCT FROM NEW.batch_id
         AND ms.status <> 'published') THEN
    RAISE EXCEPTION 'results are released only when every mark sheet of the group is published'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'result_publications_sheets_published';
  END IF;
  IF NEW.status NOT IN ('published', 'corrected') OR NEW.withdrawn_at IS NOT NULL OR NEW.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'a result version starts current'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'result_publications_status_order';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER result_publications_insert_guard BEFORE INSERT ON result_publications FOR EACH ROW EXECUTE FUNCTION result_publications_insert_guard();
