CREATE TABLE "notification_event_channels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"event" text NOT NULL,
	"channel" text NOT NULL,
	"enabled" boolean NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_event_channels_key" UNIQUE("tenant_id","event","channel"),
	CONSTRAINT "notification_event_channels_event_valid" CHECK ("notification_event_channels"."event" IN ('receipt', 'notice', 'absence', 'reminder')),
	CONSTRAINT "notification_event_channels_channel_valid" CHECK ("notification_event_channels"."channel" IN ('whatsapp', 'email'))
);
--> statement-breakpoint
CREATE TABLE "notification_opt_outs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"guardian_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"source" text NOT NULL,
	"reason" text,
	"recorded_by_user_id" uuid,
	"withdrawn_at" timestamp (3) with time zone,
	"withdrawn_by_user_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_opt_outs_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "notification_opt_outs_channel_valid" CHECK ("notification_opt_outs"."channel" IN ('all', 'whatsapp', 'email')),
	CONSTRAINT "notification_opt_outs_source_valid" CHECK ("notification_opt_outs"."source" IN ('staff', 'guardian', 'provider')),
	CONSTRAINT "notification_opt_outs_reason_valid" CHECK ("notification_opt_outs"."reason" IS NULL OR char_length("notification_opt_outs"."reason") BETWEEN 1 AND 300),
	CONSTRAINT "notification_opt_outs_withdrawn_valid" CHECK (("notification_opt_outs"."withdrawn_at" IS NULL) = ("notification_opt_outs"."withdrawn_by_user_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "notification_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"quiet_hours_start" time DEFAULT '21:00' NOT NULL,
	"quiet_hours_end" time DEFAULT '07:00' NOT NULL,
	"reminders_approved_at" timestamp (3) with time zone,
	"reminders_approved_by_user_id" uuid,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_settings_tenant_key" UNIQUE("tenant_id"),
	CONSTRAINT "notification_settings_quiet_hours_valid" CHECK ("notification_settings"."quiet_hours_start" <> "notification_settings"."quiet_hours_end"),
	CONSTRAINT "notification_settings_approval_valid" CHECK (("notification_settings"."reminders_approved_at" IS NULL) = ("notification_settings"."reminders_approved_by_user_id" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "message_templates" DROP CONSTRAINT "message_templates_event_valid";--> statement-breakpoint
ALTER TABLE "message_templates" DROP CONSTRAINT "message_templates_channel_valid";--> statement-breakpoint
ALTER TABLE "notification_jobs" DROP CONSTRAINT "notification_jobs_event_valid";--> statement-breakpoint
ALTER TABLE "notification_jobs" DROP CONSTRAINT "notification_jobs_channel_valid";--> statement-breakpoint
ALTER TABLE "notification_event_channels" ADD CONSTRAINT "notification_event_channels_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_event_channels" ADD CONSTRAINT "notification_event_channels_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_opt_outs" ADD CONSTRAINT "notification_opt_outs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_opt_outs" ADD CONSTRAINT "notification_opt_outs_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_opt_outs" ADD CONSTRAINT "notification_opt_outs_withdrawn_by_user_id_users_id_fk" FOREIGN KEY ("withdrawn_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_opt_outs" ADD CONSTRAINT "notification_opt_outs_guardian_fk" FOREIGN KEY ("tenant_id","guardian_id") REFERENCES "public"."guardians"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_settings" ADD CONSTRAINT "notification_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_settings" ADD CONSTRAINT "notification_settings_reminders_approved_by_user_id_users_id_fk" FOREIGN KEY ("reminders_approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_settings" ADD CONSTRAINT "notification_settings_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "notification_opt_outs_live_key" ON "notification_opt_outs" USING btree ("tenant_id","guardian_id","channel") WHERE "notification_opt_outs"."withdrawn_at" IS NULL;--> statement-breakpoint
ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_event_valid" CHECK ("message_templates"."event" IN ('receipt', 'notice', 'absence', 'reminder'));--> statement-breakpoint
ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_channel_valid" CHECK ("message_templates"."channel" IN ('whatsapp', 'email'));--> statement-breakpoint
ALTER TABLE "notification_jobs" ADD CONSTRAINT "notification_jobs_event_valid" CHECK ("notification_jobs"."event" IN ('receipt', 'notice', 'absence', 'reminder'));--> statement-breakpoint
ALTER TABLE "notification_jobs" ADD CONSTRAINT "notification_jobs_channel_valid" CHECK ("notification_jobs"."channel" IN ('whatsapp', 'email'));--> statement-breakpoint
CREATE FUNCTION notification_opt_outs_guard() RETURNS trigger AS $$
BEGIN
  -- Opt-outs are evidence of a guardian's wish (Phase 26A): never deleted, and the only change is withdrawing a live one.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'opt-outs are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.withdrawn_at IS NOT NULL
    OR NEW.withdrawn_at IS NULL
    OR (NEW.tenant_id, NEW.guardian_id, NEW.channel, NEW.source, NEW.reason, NEW.recorded_by_user_id, NEW.created_at)
      IS DISTINCT FROM (OLD.tenant_id, OLD.guardian_id, OLD.channel, OLD.source, OLD.reason, OLD.recorded_by_user_id, OLD.created_at)
  THEN
    RAISE EXCEPTION 'an opt-out can only be withdrawn, once' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER notification_opt_outs_guard BEFORE UPDATE OR DELETE ON notification_opt_outs FOR EACH ROW EXECUTE FUNCTION notification_opt_outs_guard();
