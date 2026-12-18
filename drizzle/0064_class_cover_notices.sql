CREATE TABLE "class_cover_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"teacher_assignment_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"guardian_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"status" text NOT NULL,
	"skip_reason" text,
	"job_id" uuid,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "class_cover_notices_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "class_cover_notices_key" UNIQUE("tenant_id","channel","idempotency_key"),
	CONSTRAINT "class_cover_notices_values_valid" CHECK ("class_cover_notices"."channel" IN ('whatsapp', 'email')
          AND char_length("class_cover_notices"."idempotency_key") BETWEEN 1 AND 200
          AND "class_cover_notices"."status" IN ('queued', 'skipped')
          AND ("class_cover_notices"."status" = 'queued') = ("class_cover_notices"."job_id" IS NOT NULL)
          AND ("class_cover_notices"."status" = 'skipped') = ("class_cover_notices"."skip_reason" IS NOT NULL)
          AND ("class_cover_notices"."skip_reason" IS NULL OR "class_cover_notices"."skip_reason" ~ '^[a-z0-9_]{1,60}$'))
);
--> statement-breakpoint
ALTER TABLE "message_templates" DROP CONSTRAINT "message_templates_event_valid";--> statement-breakpoint
ALTER TABLE "notification_event_channels" DROP CONSTRAINT "notification_event_channels_event_valid";--> statement-breakpoint
ALTER TABLE "notification_jobs" DROP CONSTRAINT "notification_jobs_event_valid";--> statement-breakpoint
ALTER TABLE "class_cover_notices" ADD CONSTRAINT "class_cover_notices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_cover_notices" ADD CONSTRAINT "class_cover_notices_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_cover_notices" ADD CONSTRAINT "class_cover_notices_assignment_fk" FOREIGN KEY ("tenant_id","teacher_assignment_id") REFERENCES "public"."teacher_assignments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_cover_notices" ADD CONSTRAINT "class_cover_notices_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_cover_notices" ADD CONSTRAINT "class_cover_notices_guardian_fk" FOREIGN KEY ("tenant_id","guardian_id") REFERENCES "public"."guardians"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_cover_notices" ADD CONSTRAINT "class_cover_notices_job_fk" FOREIGN KEY ("tenant_id","job_id") REFERENCES "public"."notification_jobs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "class_cover_notices_assignment_idx" ON "class_cover_notices" USING btree ("tenant_id","teacher_assignment_id");--> statement-breakpoint
ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_event_valid" CHECK ("message_templates"."event" IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder', 'result', 'result_corrected', 'class_cover'));--> statement-breakpoint
ALTER TABLE "notification_event_channels" ADD CONSTRAINT "notification_event_channels_event_valid" CHECK ("notification_event_channels"."event" IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder', 'result', 'result_corrected', 'class_cover'));--> statement-breakpoint
ALTER TABLE "notification_jobs" ADD CONSTRAINT "notification_jobs_event_valid" CHECK ("notification_jobs"."event" IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder', 'result', 'result_corrected', 'class_cover'));--> statement-breakpoint
-- Phase 50 (ADR-0058). Class cover messages: one row per guardian, channel and key; never deleted; only the outcome
-- moves. Down path (not run automatically): drizzle/down/0064_class_cover_notices.down.sql
CREATE TRIGGER class_cover_notices_set_updated_at BEFORE UPDATE ON class_cover_notices FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE FUNCTION class_cover_notices_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'class cover messages are never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'class_cover_notices_never_deleted';
  END IF;
  IF (NEW.tenant_id, NEW.teacher_assignment_id, NEW.student_id, NEW.guardian_id, NEW.channel, NEW.idempotency_key,
      NEW.created_by_user_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.teacher_assignment_id, OLD.student_id, OLD.guardian_id, OLD.channel, OLD.idempotency_key,
      OLD.created_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a class cover message keeps its cover, student, guardian and key'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'class_cover_notices_identity_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER class_cover_notices_guard BEFORE UPDATE OR DELETE ON class_cover_notices FOR EACH ROW EXECUTE FUNCTION class_cover_notices_guard();
