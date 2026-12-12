CREATE TABLE "ai_usage_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"status" text NOT NULL,
	"reserved_micro_usd" bigint DEFAULT 0 NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"cost_micro_usd" bigint DEFAULT 0 NOT NULL,
	"error_code" text,
	"created_by_user_id" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp (3) with time zone,
	CONSTRAINT "ai_usage_logs_status_valid" CHECK ("ai_usage_logs"."status" IN ('reserved', 'succeeded', 'failed', 'blocked')),
	CONSTRAINT "ai_usage_logs_labels_valid" CHECK ("ai_usage_logs"."purpose" ~ '^[a-z][a-z_]{0,39}$' AND "ai_usage_logs"."provider" ~ '^[a-z][a-z0-9_-]{0,29}$' AND char_length("ai_usage_logs"."model") BETWEEN 1 AND 100),
	CONSTRAINT "ai_usage_logs_amounts_valid" CHECK ("ai_usage_logs"."reserved_micro_usd" >= 0 AND "ai_usage_logs"."cost_micro_usd" >= 0 AND ("ai_usage_logs"."input_tokens" IS NULL OR "ai_usage_logs"."input_tokens" >= 0) AND ("ai_usage_logs"."output_tokens" IS NULL OR "ai_usage_logs"."output_tokens" >= 0)),
	CONSTRAINT "ai_usage_logs_error_valid" CHECK ("ai_usage_logs"."error_code" IS NULL OR "ai_usage_logs"."error_code" ~ '^[a-z0-9_]{1,60}$'),
	CONSTRAINT "ai_usage_logs_completion_valid" CHECK (("ai_usage_logs"."status" = 'reserved') = ("ai_usage_logs"."completed_at" IS NULL) AND ("ai_usage_logs"."status" <> 'blocked' OR "ai_usage_logs"."cost_micro_usd" = 0))
);
--> statement-breakpoint
ALTER TABLE "ai_usage_logs" ADD CONSTRAINT "ai_usage_logs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage_logs" ADD CONSTRAINT "ai_usage_logs_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage_logs" ADD CONSTRAINT "ai_usage_logs_workspace_fk" FOREIGN KEY ("tenant_id","workspace_id") REFERENCES "public"."carryon_workspaces"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_usage_logs_month_idx" ON "ai_usage_logs" USING btree ("tenant_id","workspace_id","created_at");--> statement-breakpoint
CREATE FUNCTION ai_usage_logs_guard() RETURNS trigger AS $$
BEGIN
  -- Usage is history (Phase 29B, ADR-0036): never deleted; only a reserved call is finished, once, and nothing that
  -- identifies it changes.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'AI usage is never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'reserved' OR NEW.status NOT IN ('succeeded', 'failed') THEN
    RAISE EXCEPTION 'only a reserved AI call can be finished, once' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.tenant_id, NEW.workspace_id, NEW.purpose, NEW.provider, NEW.reserved_micro_usd, NEW.created_by_user_id, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.workspace_id, OLD.purpose, OLD.provider, OLD.reserved_micro_usd, OLD.created_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'an AI usage row keeps what it records' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER ai_usage_logs_guard BEFORE UPDATE OR DELETE ON ai_usage_logs FOR EACH ROW EXECUTE FUNCTION ai_usage_logs_guard();
