CREATE TABLE "guardian_notification_preferences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"guardian_id" uuid NOT NULL,
	"whatsapp_opt_in" boolean DEFAULT false NOT NULL,
	"sms_opt_in" boolean DEFAULT false NOT NULL,
	"email_opt_in" boolean DEFAULT false NOT NULL,
	"notices_enabled" boolean DEFAULT true NOT NULL,
	"attendance_enabled" boolean DEFAULT true NOT NULL,
	"fees_enabled" boolean DEFAULT true NOT NULL,
	"quiet_hours_start" time DEFAULT '21:00' NOT NULL,
	"quiet_hours_end" time DEFAULT '07:00' NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guardian_notification_preferences_guardian_key" UNIQUE("tenant_id","guardian_id"),
	CONSTRAINT "guardian_notification_preferences_quiet_hours_valid" CHECK ("guardian_notification_preferences"."quiet_hours_start" <> "guardian_notification_preferences"."quiet_hours_end")
);
--> statement-breakpoint
ALTER TABLE "guardian_notification_preferences" ADD CONSTRAINT "guardian_notification_preferences_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guardian_notification_preferences" ADD CONSTRAINT "guardian_notification_preferences_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guardian_notification_preferences" ADD CONSTRAINT "guardian_notification_preferences_guardian_fk" FOREIGN KEY ("tenant_id","guardian_id") REFERENCES "public"."guardians"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Phase 21B (ADR-0028): stored only; no message is sent from these yet.
-- Down path (not run automatically): drizzle/down/0028_notification_preferences.down.sql
CREATE TRIGGER guardian_notification_preferences_set_updated_at BEFORE UPDATE ON guardian_notification_preferences FOR EACH ROW EXECUTE FUNCTION set_updated_at();
