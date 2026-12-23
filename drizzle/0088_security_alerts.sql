CREATE TABLE "security_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"subject_user_id" uuid,
	"details" jsonb NOT NULL,
	"dedupe_key" text NOT NULL,
	"occurred_at" timestamp (3) with time zone NOT NULL,
	"acknowledged_at" timestamp (3) with time zone,
	"acknowledged_by_user_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_alerts_dedupe_key" UNIQUE("tenant_id","dedupe_key"),
	CONSTRAINT "security_alerts_valid" CHECK ("security_alerts"."kind" IN ('bulk_export', 'failed_sign_ins', 'new_device_at_night', 'two_factor_off')
        AND char_length("security_alerts"."dedupe_key") BETWEEN 1 AND 200
        AND (("security_alerts"."acknowledged_at" IS NULL) = ("security_alerts"."acknowledged_by_user_id" IS NULL)))
);
--> statement-breakpoint
CREATE TABLE "sign_in_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"email_hash" text,
	"outcome" text NOT NULL,
	"network" text,
	"device_key" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sign_in_events_valid" CHECK ("sign_in_events"."outcome" IN ('success', 'failure', 'two_factor_off')
        AND ("sign_in_events"."user_id" IS NOT NULL OR "sign_in_events"."email_hash" IS NOT NULL)
        AND ("sign_in_events"."email_hash" IS NULL OR "sign_in_events"."email_hash" ~ '^[0-9a-f]{64}$')
        AND ("sign_in_events"."device_key" IS NULL OR "sign_in_events"."device_key" ~ '^[0-9a-f]{64}$')
        AND ("sign_in_events"."network" IS NULL OR char_length("sign_in_events"."network") <= 64))
);
--> statement-breakpoint
ALTER TABLE "security_alerts" ADD CONSTRAINT "security_alerts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_alerts" ADD CONSTRAINT "security_alerts_subject_user_id_users_id_fk" FOREIGN KEY ("subject_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_alerts" ADD CONSTRAINT "security_alerts_acknowledged_by_user_id_users_id_fk" FOREIGN KEY ("acknowledged_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sign_in_events" ADD CONSTRAINT "sign_in_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "security_alerts_open_idx" ON "security_alerts" USING btree ("tenant_id","acknowledged_at");--> statement-breakpoint
CREATE INDEX "sign_in_events_user_idx" ON "sign_in_events" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "sign_in_events_created_idx" ON "sign_in_events" USING btree ("created_at");--> statement-breakpoint
-- Phase 56 (ADR-0084): hand-written rules below.
-- An alert is only ever acknowledged (once); it is never edited or deleted.
CREATE FUNCTION security_alerts_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'security alerts are kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'security_alerts_kept';
  END IF;
  IF OLD.acknowledged_at IS NOT NULL
     OR (to_jsonb(NEW) - 'acknowledged_at' - 'acknowledged_by_user_id') <> (to_jsonb(OLD) - 'acknowledged_at' - 'acknowledged_by_user_id') THEN
    RAISE EXCEPTION 'a security alert is only acknowledged'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'security_alerts_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER security_alerts_guard BEFORE UPDATE OR DELETE ON security_alerts FOR EACH ROW EXECUTE FUNCTION security_alerts_guard();
