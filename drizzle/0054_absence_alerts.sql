CREATE TABLE "absence_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"guardian_id" uuid NOT NULL,
	"event" text NOT NULL,
	"channel" text NOT NULL,
	"correction_id" uuid,
	"idempotency_key" text NOT NULL,
	"status" text NOT NULL,
	"skip_reason" text,
	"job_id" uuid,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "absence_alerts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "absence_alerts_key" UNIQUE("tenant_id","event","channel","idempotency_key"),
	CONSTRAINT "absence_alerts_values_valid" CHECK ("absence_alerts"."event" IN ('absence', 'absence_corrected')
          AND "absence_alerts"."channel" IN ('whatsapp', 'email')
          AND char_length("absence_alerts"."idempotency_key") BETWEEN 1 AND 200
          AND ("absence_alerts"."event" = 'absence_corrected') = ("absence_alerts"."correction_id" IS NOT NULL)
          AND "absence_alerts"."status" IN ('queued', 'skipped')
          AND ("absence_alerts"."status" = 'queued') = ("absence_alerts"."job_id" IS NOT NULL)
          AND ("absence_alerts"."status" = 'skipped') = ("absence_alerts"."skip_reason" IS NOT NULL)
          AND ("absence_alerts"."skip_reason" IS NULL OR "absence_alerts"."skip_reason" ~ '^[a-z0-9_]{1,60}$'))
);
--> statement-breakpoint
ALTER TABLE "message_templates" DROP CONSTRAINT "message_templates_event_valid";--> statement-breakpoint
ALTER TABLE "notification_event_channels" DROP CONSTRAINT "notification_event_channels_event_valid";--> statement-breakpoint
ALTER TABLE "notification_jobs" DROP CONSTRAINT "notification_jobs_event_valid";--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD COLUMN "absence_alerts_sent_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD COLUMN "absence_alerts_sent_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "notification_settings" ADD COLUMN "absence_mode" text DEFAULT 'off' NOT NULL;--> statement-breakpoint
ALTER TABLE "absence_alerts" ADD CONSTRAINT "absence_alerts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absence_alerts" ADD CONSTRAINT "absence_alerts_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absence_alerts" ADD CONSTRAINT "absence_alerts_record_fk" FOREIGN KEY ("tenant_id","record_id","session_id") REFERENCES "public"."attendance_records"("tenant_id","id","session_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absence_alerts" ADD CONSTRAINT "absence_alerts_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absence_alerts" ADD CONSTRAINT "absence_alerts_guardian_fk" FOREIGN KEY ("tenant_id","guardian_id") REFERENCES "public"."guardians"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absence_alerts" ADD CONSTRAINT "absence_alerts_job_fk" FOREIGN KEY ("tenant_id","job_id") REFERENCES "public"."notification_jobs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absence_alerts" ADD CONSTRAINT "absence_alerts_correction_fk" FOREIGN KEY ("tenant_id","correction_id") REFERENCES "public"."attendance_corrections"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "absence_alerts_session_idx" ON "absence_alerts" USING btree ("tenant_id","session_id");--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_absence_alerts_sent_by_user_id_users_id_fk" FOREIGN KEY ("absence_alerts_sent_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_absence_alerts_valid" CHECK (("attendance_sessions"."absence_alerts_sent_at" IS NULL) = ("attendance_sessions"."absence_alerts_sent_by_user_id" IS NULL)
          AND ("attendance_sessions"."absence_alerts_sent_at" IS NULL OR "attendance_sessions"."status" = 'submitted'));--> statement-breakpoint
ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_event_valid" CHECK ("message_templates"."event" IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder'));--> statement-breakpoint
ALTER TABLE "notification_event_channels" ADD CONSTRAINT "notification_event_channels_event_valid" CHECK ("notification_event_channels"."event" IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder'));--> statement-breakpoint
ALTER TABLE "notification_jobs" ADD CONSTRAINT "notification_jobs_event_valid" CHECK ("notification_jobs"."event" IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder'));--> statement-breakpoint
ALTER TABLE "notification_settings" ADD CONSTRAINT "notification_settings_absence_mode_valid" CHECK ("notification_settings"."absence_mode" IN ('off', 'button', 'auto'));--> statement-breakpoint
-- Phase 39 (ADR-0047). A submitted register stays frozen, except that the first absence alert stamps who sent them and
-- when, once. Down path (not run automatically): drizzle/down/0054_absence_alerts.down.sql
CREATE OR REPLACE FUNCTION attendance_sessions_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'submitted' THEN
    IF (to_jsonb(NEW) - 'absence_alerts_sent_at' - 'absence_alerts_sent_by_user_id' - 'updated_at')
       IS DISTINCT FROM (to_jsonb(OLD) - 'absence_alerts_sent_at' - 'absence_alerts_sent_by_user_id' - 'updated_at')
       OR (OLD.absence_alerts_sent_at IS NOT NULL
           AND (NEW.absence_alerts_sent_at, NEW.absence_alerts_sent_by_user_id)
               IS DISTINCT FROM (OLD.absence_alerts_sent_at, OLD.absence_alerts_sent_by_user_id)) THEN
      RAISE EXCEPTION 'a submitted attendance session cannot change'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_sessions_submitted_frozen';
    END IF;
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
CREATE TRIGGER absence_alerts_set_updated_at BEFORE UPDATE ON absence_alerts FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER absence_alerts_no_delete BEFORE DELETE ON absence_alerts FOR EACH ROW EXECUTE FUNCTION attendance_never_deleted();
--> statement-breakpoint
CREATE FUNCTION absence_alerts_guard() RETURNS trigger AS $$
BEGIN
  -- Only the outcome moves (skipped -> queued, or a new job on a resend); who, what and why never change.
  IF (NEW.tenant_id, NEW.session_id, NEW.record_id, NEW.enrollment_id, NEW.student_id, NEW.guardian_id, NEW.event,
      NEW.channel, NEW.correction_id, NEW.idempotency_key, NEW.created_by_user_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.session_id, OLD.record_id, OLD.enrollment_id, OLD.student_id, OLD.guardian_id, OLD.event,
      OLD.channel, OLD.correction_id, OLD.idempotency_key, OLD.created_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'an absence alert keeps its student, guardian and key'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'absence_alerts_identity_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER absence_alerts_guard BEFORE UPDATE ON absence_alerts FOR EACH ROW EXECUTE FUNCTION absence_alerts_guard();
