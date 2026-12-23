CREATE TABLE "parent_communication_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"update_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"guardian_id" uuid NOT NULL,
	"type" text NOT NULL,
	"channel" text NOT NULL,
	"status" text NOT NULL,
	"skip_reason" text,
	"job_id" uuid,
	"queued_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "parent_communication_records_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "parent_communication_records_key" UNIQUE("tenant_id","update_id","guardian_id","channel"),
	CONSTRAINT "parent_communication_records_valid" CHECK ("parent_communication_records"."type" IN ('progress', 'milestone')
        AND "parent_communication_records"."channel" IN ('whatsapp', 'email')
        AND "parent_communication_records"."status" IN ('queued', 'skipped')
        AND ("parent_communication_records"."status" = 'queued') = ("parent_communication_records"."job_id" IS NOT NULL)
        AND ("parent_communication_records"."status" = 'skipped') = ("parent_communication_records"."skip_reason" IS NOT NULL)
        AND ("parent_communication_records"."skip_reason" IS NULL OR "parent_communication_records"."skip_reason" ~ '^[a-z0-9_]{1,60}$'))
);
--> statement-breakpoint
CREATE TABLE "parent_update_opt_outs" (
	"tenant_id" uuid NOT NULL,
	"guardian_id" uuid NOT NULL,
	"type" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "parent_update_opt_outs_pkey" PRIMARY KEY("tenant_id","guardian_id","type"),
	CONSTRAINT "parent_update_opt_outs_type_valid" CHECK ("parent_update_opt_outs"."type" IN ('progress', 'milestone'))
);
--> statement-breakpoint
CREATE TABLE "parent_update_settings" (
	"tenant_id" uuid NOT NULL,
	"type" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"min_days_between" integer NOT NULL,
	"language" text DEFAULT 'both' NOT NULL,
	"changed_by_user_id" uuid NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "parent_update_settings_pkey" PRIMARY KEY("tenant_id","type"),
	CONSTRAINT "parent_update_settings_valid" CHECK ("parent_update_settings"."type" IN ('progress', 'milestone')
        AND "parent_update_settings"."language" IN ('both', 'en', 'hi')
        AND "parent_update_settings"."min_days_between" BETWEEN 1 AND 90)
);
--> statement-breakpoint
CREATE TABLE "parent_updates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"type" text NOT NULL,
	"body" text NOT NULL,
	"how_to_help" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"written_by_user_id" uuid NOT NULL,
	"confirmed_by_user_id" uuid,
	"confirmed_at" timestamp (3) with time zone,
	"withdrawn_at" timestamp (3) with time zone,
	"withdrawn_reason" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "parent_updates_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "parent_updates_valid" CHECK ("parent_updates"."type" IN ('progress', 'milestone')
        AND "parent_updates"."status" IN ('draft', 'confirmed', 'withdrawn')
        AND btrim("parent_updates"."body") <> '' AND char_length("parent_updates"."body") <= 600
        AND char_length("parent_updates"."how_to_help") <= 300
        AND ("parent_updates"."status" = 'draft') = ("parent_updates"."confirmed_at" IS NULL)
        AND ("parent_updates"."confirmed_at" IS NULL) = ("parent_updates"."confirmed_by_user_id" IS NULL)
        AND ("parent_updates"."status" = 'withdrawn') = ("parent_updates"."withdrawn_at" IS NOT NULL)
        AND ("parent_updates"."withdrawn_at" IS NULL) = ("parent_updates"."withdrawn_reason" IS NULL)
        AND ("parent_updates"."withdrawn_reason" IS NULL OR (btrim("parent_updates"."withdrawn_reason") <> '' AND char_length("parent_updates"."withdrawn_reason") <= 300)))
);
--> statement-breakpoint
ALTER TABLE "message_templates" DROP CONSTRAINT "message_templates_event_valid";--> statement-breakpoint
ALTER TABLE "notification_event_channels" DROP CONSTRAINT "notification_event_channels_event_valid";--> statement-breakpoint
ALTER TABLE "notification_jobs" DROP CONSTRAINT "notification_jobs_event_valid";--> statement-breakpoint
ALTER TABLE "impact_evaluations" DROP CONSTRAINT "impact_evaluations_values_valid";--> statement-breakpoint
ALTER TABLE "impact_measurements" DROP CONSTRAINT "impact_measurements_values_valid";--> statement-breakpoint
ALTER TABLE "parent_communication_records" ADD CONSTRAINT "parent_communication_records_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parent_communication_records" ADD CONSTRAINT "parent_communication_records_queued_by_user_id_users_id_fk" FOREIGN KEY ("queued_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parent_communication_records" ADD CONSTRAINT "parent_communication_records_update_fk" FOREIGN KEY ("tenant_id","update_id") REFERENCES "public"."parent_updates"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parent_communication_records" ADD CONSTRAINT "parent_communication_records_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parent_communication_records" ADD CONSTRAINT "parent_communication_records_guardian_fk" FOREIGN KEY ("tenant_id","guardian_id") REFERENCES "public"."guardians"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parent_communication_records" ADD CONSTRAINT "parent_communication_records_job_fk" FOREIGN KEY ("tenant_id","job_id") REFERENCES "public"."notification_jobs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parent_update_opt_outs" ADD CONSTRAINT "parent_update_opt_outs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parent_update_opt_outs" ADD CONSTRAINT "parent_update_opt_outs_guardian_fk" FOREIGN KEY ("tenant_id","guardian_id") REFERENCES "public"."guardians"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parent_update_settings" ADD CONSTRAINT "parent_update_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parent_update_settings" ADD CONSTRAINT "parent_update_settings_changed_by_user_id_users_id_fk" FOREIGN KEY ("changed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parent_updates" ADD CONSTRAINT "parent_updates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parent_updates" ADD CONSTRAINT "parent_updates_written_by_user_id_users_id_fk" FOREIGN KEY ("written_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parent_updates" ADD CONSTRAINT "parent_updates_confirmed_by_user_id_users_id_fk" FOREIGN KEY ("confirmed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parent_updates" ADD CONSTRAINT "parent_updates_student_fk" FOREIGN KEY ("tenant_id","student_id") REFERENCES "public"."students"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "parent_communication_records_cap_idx" ON "parent_communication_records" USING btree ("tenant_id","guardian_id","type","created_at");--> statement-breakpoint
CREATE INDEX "parent_updates_student_idx" ON "parent_updates" USING btree ("tenant_id","student_id");--> statement-breakpoint
ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_event_valid" CHECK ("message_templates"."event" IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder', 'result', 'result_corrected', 'class_cover', 'learning_note', 'parent_update'));--> statement-breakpoint
ALTER TABLE "notification_event_channels" ADD CONSTRAINT "notification_event_channels_event_valid" CHECK ("notification_event_channels"."event" IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder', 'result', 'result_corrected', 'class_cover', 'learning_note', 'parent_update'));--> statement-breakpoint
ALTER TABLE "notification_jobs" ADD CONSTRAINT "notification_jobs_event_valid" CHECK ("notification_jobs"."event" IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder', 'result', 'result_corrected', 'class_cover', 'learning_note', 'parent_update'));--> statement-breakpoint
ALTER TABLE "impact_evaluations" ADD CONSTRAINT "impact_evaluations_values_valid" CHECK ("impact_evaluations"."design" IN ('before_after', 'comparison')
        AND "impact_evaluations"."status" IN ('draft', 'running', 'reported')
        AND btrim("impact_evaluations"."title") <> '' AND char_length("impact_evaluations"."title") <= 120
        AND btrim("impact_evaluations"."question") <> '' AND char_length("impact_evaluations"."question") <= 500
        AND jsonb_typeof("impact_evaluations"."cohort") = 'object'
        AND jsonb_typeof("impact_evaluations"."cohort" -> 'groups') = 'array' AND jsonb_array_length("impact_evaluations"."cohort" -> 'groups') BETWEEN 1 AND 50
        AND jsonb_typeof("impact_evaluations"."cohort" -> 'comparison') = 'array' AND jsonb_array_length("impact_evaluations"."cohort" -> 'comparison') <= 50
        AND (("impact_evaluations"."design" = 'comparison') = (jsonb_array_length("impact_evaluations"."cohort" -> 'comparison') > 0))
        AND jsonb_typeof("impact_evaluations"."measures") = 'array' AND jsonb_array_length("impact_evaluations"."measures") BETWEEN 1 AND 16
        AND "impact_evaluations"."baseline_from" <= "impact_evaluations"."baseline_to"
        AND "impact_evaluations"."follow_up_from" <= "impact_evaluations"."follow_up_to"
        AND ("impact_evaluations"."design" = 'comparison' OR "impact_evaluations"."baseline_to" < "impact_evaluations"."follow_up_from")
        AND ("impact_evaluations"."status" = 'draft') = ("impact_evaluations"."started_at" IS NULL)
        AND ("impact_evaluations"."change_reason" IS NULL OR char_length("impact_evaluations"."change_reason") BETWEEN 1 AND 300));--> statement-breakpoint
ALTER TABLE "impact_measurements" ADD CONSTRAINT "impact_measurements_values_valid" CHECK ("impact_measurements"."phase" IN ('baseline', 'follow_up') AND "impact_measurements"."arm" IN ('pilot', 'comparison')
        AND "impact_measurements"."measure" IN ('check_understood_share', 'retention_understood_share', 'lesson_records_per_week', 'lesson_record_minutes', 'parent_requests_per_week', 'report_hours_per_week', 'exam_average_percent', 'teacher_concept_confidence', 'attendance_marking_minutes', 'attendance_card_useful', 'support_improved_share', 'student_experience', 'parent_update_delivered_share', 'parent_update_useful', 'support_requests_per_week', 'running_cost_rupees')
        AND ("impact_measurements"."value" IS NULL) = ("impact_measurements"."missing_reason" IS NOT NULL)
        AND ("impact_measurements"."missing_reason" IS NULL OR "impact_measurements"."missing_reason" IN ('no_data', 'too_few'))
        AND ("impact_measurements"."sample_size" IS NULL OR "impact_measurements"."sample_size" >= 0)
        AND ("impact_measurements"."source" ~ '^computed:[a-z_]+$' OR ("impact_measurements"."source" LIKE 'entered: %' AND char_length("impact_measurements"."source") BETWEEN 10 AND 300)));--> statement-breakpoint
-- Phase 73 (ADR-0078): hand-written rules below.
CREATE TRIGGER parent_updates_set_updated_at BEFORE UPDATE ON parent_updates FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER parent_update_settings_set_updated_at BEFORE UPDATE ON parent_update_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- A draft may be edited; a confirmed update never changes except to be withdrawn, and is never deleted.
CREATE FUNCTION parent_updates_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'draft' THEN
      RAISE EXCEPTION 'a confirmed parent update is withdrawn, not deleted'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'parent_updates_kept';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.student_id <> OLD.student_id OR NEW.type <> OLD.type OR NEW.written_by_user_id <> OLD.written_by_user_id THEN
    RAISE EXCEPTION 'who and what a parent update is about never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'parent_updates_frozen';
  END IF;
  IF OLD.status = 'withdrawn' OR (OLD.status = 'confirmed' AND (NEW.status <> 'withdrawn'
      OR (to_jsonb(NEW) - 'status' - 'withdrawn_at' - 'withdrawn_reason' - 'updated_at')
         IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'withdrawn_at' - 'withdrawn_reason' - 'updated_at'))) THEN
    RAISE EXCEPTION 'a confirmed parent update is only withdrawn'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'parent_updates_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER parent_updates_guard BEFORE UPDATE OR DELETE ON parent_updates FOR EACH ROW EXECUTE FUNCTION parent_updates_guard();
--> statement-breakpoint
-- Only a confirmed update of the same child and type is ever queued; records are never changed or deleted.
CREATE FUNCTION parent_communication_records_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'communication records are never changed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'parent_communication_records_kept';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM parent_updates u WHERE u.tenant_id = NEW.tenant_id AND u.id = NEW.update_id
      AND u.status = 'confirmed' AND u.student_id = NEW.student_id AND u.type = NEW.type) THEN
    RAISE EXCEPTION 'only a confirmed update of this child and type is sent'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'parent_communication_records_confirmed';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER parent_communication_records_guard BEFORE INSERT OR UPDATE OR DELETE ON parent_communication_records FOR EACH ROW EXECUTE FUNCTION parent_communication_records_guard();
