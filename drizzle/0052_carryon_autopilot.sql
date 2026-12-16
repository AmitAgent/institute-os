CREATE TABLE "carryon_autopilot_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"week" text NOT NULL,
	"state" text DEFAULT 'running' NOT NULL,
	"stage" text DEFAULT 'topic' NOT NULL,
	"content_type" text,
	"language" text NOT NULL,
	"topic" text,
	"category" text,
	"script" text,
	"project_id" uuid,
	"planned_for" timestamp (3) with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"lease_until" timestamp (3) with time zone,
	"cost_micro_usd" bigint DEFAULT 0 NOT NULL,
	"error_code" text,
	"decided_by_user_id" uuid,
	"decided_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carryon_autopilot_runs_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "carryon_autopilot_runs_week_key" UNIQUE("tenant_id","workspace_id","week"),
	CONSTRAINT "carryon_autopilot_runs_values_valid" CHECK ("carryon_autopilot_runs"."week" ~ '^[0-9]{4}-W(0[1-9]|[1-4][0-9]|5[0-3])$'
        AND "carryon_autopilot_runs"."state" IN ('running', 'ready_for_approval', 'approved', 'failed', 'skipped', 'cancelled')
        AND "carryon_autopilot_runs"."stage" IN ('topic', 'script', 'project', 'metadata', 'thumbnail', 'done')
        AND ("carryon_autopilot_runs"."content_type" IS NULL OR "carryon_autopilot_runs"."content_type" IN ('short', 'long_form'))
        AND "carryon_autopilot_runs"."language" IN ('en', 'hi')
        AND ("carryon_autopilot_runs"."topic" IS NULL OR char_length("carryon_autopilot_runs"."topic") BETWEEN 1 AND 200)
        AND ("carryon_autopilot_runs"."script" IS NULL OR char_length("carryon_autopilot_runs"."script") BETWEEN 1 AND 20000)
        AND "carryon_autopilot_runs"."attempts" BETWEEN 0 AND 10
        AND "carryon_autopilot_runs"."cost_micro_usd" >= 0
        AND ("carryon_autopilot_runs"."error_code" IS NULL OR "carryon_autopilot_runs"."error_code" ~ '^[a-z0-9_]{1,60}$')
        AND ("carryon_autopilot_runs"."state" NOT IN ('ready_for_approval', 'approved') OR ("carryon_autopilot_runs"."stage" = 'done' AND "carryon_autopilot_runs"."project_id" IS NOT NULL))
        AND (("carryon_autopilot_runs"."state" IN ('approved', 'skipped')) <= ("carryon_autopilot_runs"."decided_at" IS NOT NULL))
        AND ("carryon_autopilot_runs"."state" <> 'failed' OR "carryon_autopilot_runs"."error_code" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "carryon_autopilot_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"acting_user_id" uuid,
	"weekday" smallint DEFAULT 5 NOT NULL,
	"publish_time" text DEFAULT '17:00' NOT NULL,
	"format" text DEFAULT 'short' NOT NULL,
	"language" text DEFAULT 'en' NOT NULL,
	"topic_categories" text[] DEFAULT '{}'::text[] NOT NULL,
	"audience" text DEFAULT '' NOT NULL,
	"visibility" text DEFAULT 'private' NOT NULL,
	"approval_mode" text DEFAULT 'human_approval' NOT NULL,
	"run_budget_micro_usd" bigint DEFAULT 0 NOT NULL,
	"month_budget_micro_usd" bigint DEFAULT 0 NOT NULL,
	"production_cap_micro_usd" bigint DEFAULT 0 NOT NULL,
	"pause_from" date,
	"pause_until" date,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carryon_autopilot_settings_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "carryon_autopilot_settings_workspace_key" UNIQUE("tenant_id","workspace_id"),
	CONSTRAINT "carryon_autopilot_settings_values_valid" CHECK ("carryon_autopilot_settings"."weekday" BETWEEN 1 AND 7
        AND "carryon_autopilot_settings"."publish_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        AND "carryon_autopilot_settings"."format" IN ('short', 'long_form', 'ai_selected')
        AND "carryon_autopilot_settings"."language" IN ('en', 'hi')
        AND cardinality("carryon_autopilot_settings"."topic_categories") <= 8
        AND char_length("carryon_autopilot_settings"."audience") <= 300
        AND "carryon_autopilot_settings"."visibility" IN ('private', 'unlisted')
        AND "carryon_autopilot_settings"."approval_mode" = 'human_approval'
        AND "carryon_autopilot_settings"."run_budget_micro_usd" BETWEEN 0 AND 20000000
        AND "carryon_autopilot_settings"."month_budget_micro_usd" BETWEEN 0 AND 100000000
        AND "carryon_autopilot_settings"."production_cap_micro_usd" BETWEEN 0 AND 100000000
        AND ("carryon_autopilot_settings"."pause_from" IS NULL) = ("carryon_autopilot_settings"."pause_until" IS NULL)
        AND ("carryon_autopilot_settings"."pause_until" IS NULL OR "carryon_autopilot_settings"."pause_until" >= "carryon_autopilot_settings"."pause_from")),
	CONSTRAINT "carryon_autopilot_settings_enabled_valid" CHECK (NOT "carryon_autopilot_settings"."enabled" OR ("carryon_autopilot_settings"."acting_user_id" IS NOT NULL
        AND "carryon_autopilot_settings"."run_budget_micro_usd" > 0
        AND "carryon_autopilot_settings"."month_budget_micro_usd" >= "carryon_autopilot_settings"."run_budget_micro_usd"
        AND cardinality("carryon_autopilot_settings"."topic_categories") >= 1))
);
--> statement-breakpoint
CREATE TABLE "carryon_autopilot_stages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"attempt" integer NOT NULL,
	"outcome" text NOT NULL,
	"usage_id" uuid,
	"cost_micro_usd" bigint DEFAULT 0 NOT NULL,
	"error_code" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carryon_autopilot_stages_values_valid" CHECK ("carryon_autopilot_stages"."stage" IN ('topic', 'script', 'project', 'metadata', 'thumbnail')
        AND "carryon_autopilot_stages"."outcome" IN ('succeeded', 'failed')
        AND "carryon_autopilot_stages"."attempt" BETWEEN 1 AND 10
        AND "carryon_autopilot_stages"."cost_micro_usd" >= 0
        AND ("carryon_autopilot_stages"."outcome" = 'succeeded') = ("carryon_autopilot_stages"."error_code" IS NULL)
        AND ("carryon_autopilot_stages"."error_code" IS NULL OR "carryon_autopilot_stages"."error_code" ~ '^[a-z0-9_]{1,60}$'))
);
--> statement-breakpoint
ALTER TABLE "carryon_autopilot_runs" ADD CONSTRAINT "carryon_autopilot_runs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_autopilot_runs" ADD CONSTRAINT "carryon_autopilot_runs_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_autopilot_runs" ADD CONSTRAINT "carryon_autopilot_runs_workspace_fk" FOREIGN KEY ("tenant_id","workspace_id") REFERENCES "public"."carryon_workspaces"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_autopilot_runs" ADD CONSTRAINT "carryon_autopilot_runs_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."carryon_content_projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_autopilot_settings" ADD CONSTRAINT "carryon_autopilot_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_autopilot_settings" ADD CONSTRAINT "carryon_autopilot_settings_acting_user_id_users_id_fk" FOREIGN KEY ("acting_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_autopilot_settings" ADD CONSTRAINT "carryon_autopilot_settings_workspace_fk" FOREIGN KEY ("tenant_id","workspace_id") REFERENCES "public"."carryon_workspaces"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_autopilot_stages" ADD CONSTRAINT "carryon_autopilot_stages_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_autopilot_stages" ADD CONSTRAINT "carryon_autopilot_stages_usage_id_ai_usage_logs_id_fk" FOREIGN KEY ("usage_id") REFERENCES "public"."ai_usage_logs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_autopilot_stages" ADD CONSTRAINT "carryon_autopilot_stages_run_fk" FOREIGN KEY ("tenant_id","run_id") REFERENCES "public"."carryon_autopilot_runs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "carryon_autopilot_runs_due_idx" ON "carryon_autopilot_runs" USING btree ("next_attempt_at") WHERE "carryon_autopilot_runs"."state" = 'running';--> statement-breakpoint
CREATE INDEX "carryon_autopilot_stages_run_idx" ON "carryon_autopilot_stages" USING btree ("tenant_id","run_id");--> statement-breakpoint
CREATE TRIGGER carryon_autopilot_settings_set_updated_at BEFORE UPDATE ON carryon_autopilot_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER carryon_autopilot_runs_set_updated_at BEFORE UPDATE ON carryon_autopilot_runs FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE FUNCTION carryon_autopilot_guard() RETURNS trigger AS $$
BEGIN
  -- Phase 38, ADR-0045: AutoPilot settings, runs and stage records are history and never deleted.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% rows are never deleted', TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF TG_TABLE_NAME = 'carryon_autopilot_stages' THEN
    RAISE EXCEPTION 'an AutoPilot stage record is never changed' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.workspace_id IS DISTINCT FROM OLD.workspace_id THEN
    RAISE EXCEPTION 'a row keeps its institute and workspace' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_TABLE_NAME = 'carryon_autopilot_runs' THEN
    IF NEW.week IS DISTINCT FROM OLD.week
       OR (OLD.project_id IS NOT NULL AND NEW.project_id IS DISTINCT FROM OLD.project_id) THEN
      RAISE EXCEPTION 'an AutoPilot run keeps its week and project' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.state IN ('approved', 'skipped', 'cancelled') AND (NEW.state, NEW.stage, NEW.decided_at)
       IS DISTINCT FROM (OLD.state, OLD.stage, OLD.decided_at) THEN
      RAISE EXCEPTION 'an approved, skipped or cancelled AutoPilot run is final' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER carryon_autopilot_settings_guard BEFORE UPDATE OR DELETE ON carryon_autopilot_settings FOR EACH ROW EXECUTE FUNCTION carryon_autopilot_guard();--> statement-breakpoint
CREATE TRIGGER carryon_autopilot_runs_guard BEFORE UPDATE OR DELETE ON carryon_autopilot_runs FOR EACH ROW EXECUTE FUNCTION carryon_autopilot_guard();--> statement-breakpoint
CREATE TRIGGER carryon_autopilot_stages_guard BEFORE UPDATE OR DELETE ON carryon_autopilot_stages FOR EACH ROW EXECUTE FUNCTION carryon_autopilot_guard();
