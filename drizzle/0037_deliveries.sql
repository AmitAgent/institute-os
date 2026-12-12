CREATE TABLE "message_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"event" text NOT NULL,
	"channel" text NOT NULL,
	"language" text DEFAULT 'en' NOT NULL,
	"provider_template" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_templates_event_key" UNIQUE("tenant_id","event","channel","language"),
	CONSTRAINT "message_templates_event_valid" CHECK ("message_templates"."event" IN ('receipt')),
	CONSTRAINT "message_templates_channel_valid" CHECK ("message_templates"."channel" IN ('whatsapp')),
	CONSTRAINT "message_templates_language_valid" CHECK ("message_templates"."language" ~ '^[a-z]{2}(_[A-Z]{2})?$'),
	CONSTRAINT "message_templates_name_valid" CHECK ("message_templates"."provider_template" ~ '^[a-z0-9_]+$' AND char_length("message_templates"."provider_template") <= 512)
);
--> statement-breakpoint
CREATE TABLE "notification_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"event" text NOT NULL,
	"channel" text NOT NULL,
	"guardian_id" uuid NOT NULL,
	"resource_type" text NOT NULL,
	"resource_id" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"provider_message_id" text,
	"error_code" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp (3) with time zone,
	"delivered_at" timestamp (3) with time zone,
	"read_at" timestamp (3) with time zone,
	"failed_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_deliveries_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "notification_deliveries_job_guardian_key" UNIQUE("tenant_id","job_id","guardian_id"),
	CONSTRAINT "notification_deliveries_status_valid" CHECK ("notification_deliveries"."status" IN ('pending', 'queued', 'sent', 'delivered', 'read', 'failed', 'retry_scheduled')),
	CONSTRAINT "notification_deliveries_error_valid" CHECK ("notification_deliveries"."error_code" IS NULL OR "notification_deliveries"."error_code" ~ '^[a-z0-9_]{1,60}$'),
	CONSTRAINT "notification_deliveries_provider_id_valid" CHECK ("notification_deliveries"."provider_message_id" IS NULL OR char_length("notification_deliveries"."provider_message_id") BETWEEN 1 AND 200),
	CONSTRAINT "notification_deliveries_failed_valid" CHECK (("notification_deliveries"."status" = 'failed') = ("notification_deliveries"."failed_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "message_templates" ADD CONSTRAINT "message_templates_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_job_fk" FOREIGN KEY ("tenant_id","job_id") REFERENCES "public"."notification_jobs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_guardian_fk" FOREIGN KEY ("tenant_id","guardian_id") REFERENCES "public"."guardians"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "notification_deliveries_provider_id_key" ON "notification_deliveries" USING btree ("provider_message_id") WHERE "notification_deliveries"."provider_message_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "notification_deliveries_resource_idx" ON "notification_deliveries" USING btree ("tenant_id","resource_type","resource_id");--> statement-breakpoint
CREATE INDEX "notification_deliveries_month_idx" ON "notification_deliveries" USING btree ("tenant_id","sent_at");--> statement-breakpoint
-- Phase 25A.2 (ADR-0032). Down path (not run automatically): drizzle/down/0037_deliveries.down.sql
CREATE TRIGGER message_templates_set_updated_at BEFORE UPDATE ON message_templates FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER notification_deliveries_set_updated_at BEFORE UPDATE ON notification_deliveries FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- A delivery's state only moves forward: pending/retry_scheduled -> queued -> sent -> delivered -> read, or failed.
-- Repeating the same state (a webhook sent twice) is allowed; read and failed are final. Identity never changes.
CREATE FUNCTION notification_deliveries_guard() RETURNS trigger AS $$
DECLARE
  ok boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'deliveries are kept as a record, never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'notification_deliveries_never_deleted';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('pending', 'failed') THEN
      RAISE EXCEPTION 'a delivery starts as pending (or failed when it cannot be sent)'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'notification_deliveries_transition_invalid';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.tenant_id, NEW.job_id, NEW.event, NEW.channel, NEW.guardian_id, NEW.resource_type, NEW.resource_id)
     IS DISTINCT FROM (OLD.tenant_id, OLD.job_id, OLD.event, OLD.channel, OLD.guardian_id, OLD.resource_type, OLD.resource_id) THEN
    RAISE EXCEPTION 'a delivery''s identity never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'notification_deliveries_identity_frozen';
  END IF;
  IF OLD.provider_message_id IS NOT NULL AND NEW.provider_message_id IS DISTINCT FROM OLD.provider_message_id THEN
    RAISE EXCEPTION 'the provider message id never changes once set'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'notification_deliveries_identity_frozen';
  END IF;
  ok := NEW.status = OLD.status AND OLD.status NOT IN ('read', 'failed')
    OR (OLD.status IN ('pending', 'retry_scheduled') AND NEW.status IN ('queued', 'failed', 'retry_scheduled'))
    OR (OLD.status = 'queued' AND NEW.status IN ('sent', 'delivered', 'read', 'failed', 'retry_scheduled'))
    OR (OLD.status = 'sent' AND NEW.status IN ('delivered', 'read', 'failed'))
    OR (OLD.status = 'delivered' AND NEW.status = 'read');
  IF NOT ok THEN
    RAISE EXCEPTION 'delivery state cannot go from % to %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'notification_deliveries_transition_invalid';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER notification_deliveries_guard BEFORE INSERT OR UPDATE OR DELETE ON notification_deliveries FOR EACH ROW EXECUTE FUNCTION notification_deliveries_guard();
