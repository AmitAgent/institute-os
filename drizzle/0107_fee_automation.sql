CREATE TABLE "fee_billing_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"period_month" date NOT NULL,
	"started_by_user_id" uuid NOT NULL,
	"invoices" integer NOT NULL,
	"total_paise" bigint NOT NULL,
	"no_fee" integer NOT NULL,
	"conflicts" integer NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_billing_runs_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "fee_billing_runs_valid" CHECK ("fee_billing_runs"."kind" IN ('automatic', 'manual') AND extract(day from "fee_billing_runs"."period_month") = 1
        AND "fee_billing_runs"."invoices" >= 0 AND "fee_billing_runs"."total_paise" >= 0 AND "fee_billing_runs"."no_fee" >= 0 AND "fee_billing_runs"."conflicts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "fee_billing_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"automatic" boolean DEFAULT false NOT NULL,
	"billing_day" integer NOT NULL,
	"first_month" date NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_billing_settings_valid" CHECK ("fee_billing_settings"."billing_day" BETWEEN 1 AND 28 AND extract(day from "fee_billing_settings"."first_month") = 1)
);
--> statement-breakpoint
ALTER TABLE "notification_settings" ADD COLUMN "reminder_every" text DEFAULT 'week' NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_settings" ADD COLUMN "reminder_first_after_days" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_billing_runs" ADD CONSTRAINT "fee_billing_runs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_billing_runs" ADD CONSTRAINT "fee_billing_runs_started_by_user_id_users_id_fk" FOREIGN KEY ("started_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_billing_settings" ADD CONSTRAINT "fee_billing_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_billing_settings" ADD CONSTRAINT "fee_billing_settings_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fee_billing_runs_one_automatic_key" ON "fee_billing_runs" USING btree ("tenant_id","period_month") WHERE "fee_billing_runs"."kind" = 'automatic';--> statement-breakpoint
CREATE INDEX "fee_billing_runs_tenant_created_idx" ON "fee_billing_runs" USING btree ("tenant_id","created_at");--> statement-breakpoint
ALTER TABLE "notification_settings" ADD CONSTRAINT "notification_settings_reminder_valid" CHECK ("notification_settings"."reminder_every" IN ('week', 'two_weeks', 'month') AND "notification_settings"."reminder_first_after_days" BETWEEN 1 AND 60);--> statement-breakpoint
CREATE FUNCTION fee_billing_runs_frozen() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'fee_billing_runs rows are kept as they were'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_billing_runs_frozen';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER fee_billing_runs_no_change BEFORE UPDATE OR DELETE ON fee_billing_runs FOR EACH ROW EXECUTE FUNCTION fee_billing_runs_frozen();
--> statement-breakpoint
ALTER TABLE fee_billing_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON fee_billing_settings USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));
--> statement-breakpoint
ALTER TABLE fee_billing_runs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON fee_billing_runs USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));
