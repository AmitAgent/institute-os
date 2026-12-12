CREATE TABLE "notification_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"event" text NOT NULL,
	"channel" text NOT NULL,
	"resource_type" text NOT NULL,
	"resource_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 6 NOT NULL,
	"next_run_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"locked_at" timestamp (3) with time zone,
	"locked_by" text,
	"last_error_code" text,
	"finished_at" timestamp (3) with time zone,
	"created_by_user_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_jobs_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "notification_jobs_idempotency_key" UNIQUE("tenant_id","event","channel","idempotency_key"),
	CONSTRAINT "notification_jobs_event_valid" CHECK ("notification_jobs"."event" IN ('receipt')),
	CONSTRAINT "notification_jobs_channel_valid" CHECK ("notification_jobs"."channel" IN ('whatsapp')),
	CONSTRAINT "notification_jobs_status_valid" CHECK ("notification_jobs"."status" IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
	CONSTRAINT "notification_jobs_key_valid" CHECK (char_length("notification_jobs"."idempotency_key") BETWEEN 1 AND 200),
	CONSTRAINT "notification_jobs_attempts_valid" CHECK ("notification_jobs"."attempts" >= 0 AND "notification_jobs"."max_attempts" BETWEEN 1 AND 20 AND "notification_jobs"."attempts" <= "notification_jobs"."max_attempts"),
	CONSTRAINT "notification_jobs_lock_valid" CHECK (("notification_jobs"."status" = 'running') = ("notification_jobs"."locked_at" IS NOT NULL)),
	CONSTRAINT "notification_jobs_finished_valid" CHECK (("notification_jobs"."status" IN ('succeeded', 'failed', 'cancelled')) = ("notification_jobs"."finished_at" IS NOT NULL)),
	CONSTRAINT "notification_jobs_error_valid" CHECK ("notification_jobs"."last_error_code" IS NULL OR "notification_jobs"."last_error_code" ~ '^[a-z0-9_]{1,60}$')
);
--> statement-breakpoint
ALTER TABLE "notification_jobs" ADD CONSTRAINT "notification_jobs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notification_jobs_due_idx" ON "notification_jobs" USING btree ("next_run_at") WHERE "notification_jobs"."status" IN ('queued', 'running');--> statement-breakpoint
CREATE INDEX "notification_jobs_resource_idx" ON "notification_jobs" USING btree ("tenant_id","resource_type","resource_id");--> statement-breakpoint
-- Phase 25A.1 (ADR-0032). Down path (not run automatically): drizzle/down/0036_notification_jobs.down.sql
CREATE TRIGGER notification_jobs_set_updated_at BEFORE UPDATE ON notification_jobs FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- A finished job never changes, and its identity (institute, event, channel, resource, key) never changes.
CREATE FUNCTION notification_jobs_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'jobs are kept as a record, never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'notification_jobs_never_deleted';
  END IF;
  IF OLD.status IN ('succeeded', 'failed', 'cancelled') THEN
    RAISE EXCEPTION 'a finished job never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'notification_jobs_finished_frozen';
  END IF;
  IF (NEW.tenant_id, NEW.event, NEW.channel, NEW.resource_type, NEW.resource_id, NEW.idempotency_key, NEW.created_by_user_id)
     IS DISTINCT FROM (OLD.tenant_id, OLD.event, OLD.channel, OLD.resource_type, OLD.resource_id, OLD.idempotency_key, OLD.created_by_user_id) THEN
    RAISE EXCEPTION 'a job''s identity never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'notification_jobs_identity_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER notification_jobs_guard BEFORE UPDATE OR DELETE ON notification_jobs FOR EACH ROW EXECUTE FUNCTION notification_jobs_guard();
