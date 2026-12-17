CREATE TABLE "assistant_budgets" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"monthly_limit_micro_usd" bigint DEFAULT 0 NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_budgets_limit_valid" CHECK ("assistant_budgets"."monthly_limit_micro_usd" >= 0 AND "assistant_budgets"."monthly_limit_micro_usd" <= 1000000000)
);
--> statement-breakpoint
CREATE TABLE "assistant_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"status" text NOT NULL,
	"tool_names" text[] DEFAULT '{}'::text[] NOT NULL,
	"reserved_micro_usd" bigint DEFAULT 0 NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"cost_micro_usd" bigint DEFAULT 0 NOT NULL,
	"error_code" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp (3) with time zone,
	CONSTRAINT "assistant_usage_status_valid" CHECK ("assistant_usage"."status" IN ('reserved', 'succeeded', 'failed', 'blocked')),
	CONSTRAINT "assistant_usage_labels_valid" CHECK ("assistant_usage"."provider" ~ '^[a-z][a-z0-9_-]{0,29}$' AND char_length("assistant_usage"."model") BETWEEN 1 AND 100),
	CONSTRAINT "assistant_usage_tools_valid" CHECK (tool_names <@ ARRAY['attendanceSummary', 'absentStudents', 'pendingFees', 'collections', 'examResults', 'pendingApprovals', 'overdueTasks', 'proposeAbsenceAlert', 'proposeTask']::text[] AND cardinality(tool_names) <= 3),
	CONSTRAINT "assistant_usage_amounts_valid" CHECK ("assistant_usage"."reserved_micro_usd" >= 0 AND "assistant_usage"."cost_micro_usd" >= 0 AND ("assistant_usage"."input_tokens" IS NULL OR "assistant_usage"."input_tokens" >= 0) AND ("assistant_usage"."output_tokens" IS NULL OR "assistant_usage"."output_tokens" >= 0)),
	CONSTRAINT "assistant_usage_error_valid" CHECK ("assistant_usage"."error_code" IS NULL OR "assistant_usage"."error_code" ~ '^[a-z0-9_]{1,60}$'),
	CONSTRAINT "assistant_usage_completion_valid" CHECK (("assistant_usage"."status" = 'reserved') = ("assistant_usage"."completed_at" IS NULL) AND ("assistant_usage"."status" <> 'blocked' OR "assistant_usage"."cost_micro_usd" = 0))
);
--> statement-breakpoint
ALTER TABLE "assistant_budgets" ADD CONSTRAINT "assistant_budgets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_budgets" ADD CONSTRAINT "assistant_budgets_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_usage" ADD CONSTRAINT "assistant_usage_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_usage" ADD CONSTRAINT "assistant_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assistant_usage_month_idx" ON "assistant_usage" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE FUNCTION assistant_usage_guard() RETURNS trigger AS $$
BEGIN
  -- Assistant usage is history (Phase 48, ADR-0056): never deleted; only a reserved call is finished, once, and
  -- nothing that identifies it changes. The tools used may be recorded when it finishes.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'assistant usage is never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status <> 'reserved' OR NEW.status NOT IN ('succeeded', 'failed') THEN
    RAISE EXCEPTION 'only a reserved assistant call can be finished, once' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.tenant_id, NEW.user_id, NEW.provider, NEW.reserved_micro_usd, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.user_id, OLD.provider, OLD.reserved_micro_usd, OLD.created_at) THEN
    RAISE EXCEPTION 'an assistant usage row keeps what it records' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER assistant_usage_guard BEFORE UPDATE OR DELETE ON assistant_usage FOR EACH ROW EXECUTE FUNCTION assistant_usage_guard();
--> statement-breakpoint
CREATE TRIGGER assistant_budgets_set_updated_at BEFORE UPDATE ON assistant_budgets FOR EACH ROW EXECUTE FUNCTION set_updated_at();
