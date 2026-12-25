CREATE TABLE "provider_costs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"paid_on" date NOT NULL,
	"institute_slug" text,
	"label" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_costs_valid" CHECK (btrim("provider_costs"."label") <> '' AND char_length("provider_costs"."label") <= 120 AND "provider_costs"."amount_paise" > 0)
);
--> statement-breakpoint
CREATE TABLE "provider_institute_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"input" jsonb NOT NULL,
	"owner_password_hash" text,
	"status" text DEFAULT 'waiting' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"problem" text,
	"requested_by" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_institute_jobs_valid" CHECK ("provider_institute_jobs"."status" IN ('waiting', 'running', 'done', 'failed')
        AND ("provider_institute_jobs"."status" = 'done') = ("provider_institute_jobs"."owner_password_hash" IS NULL)
        AND ("provider_institute_jobs"."status" = 'failed') = ("provider_institute_jobs"."problem" IS NOT NULL)
        AND coalesce(char_length("provider_institute_jobs"."problem"), 0) <= 500)
);
--> statement-breakpoint
ALTER TABLE "support_requests" DROP CONSTRAINT "support_requests_topic_valid";--> statement-breakpoint
CREATE INDEX "provider_costs_paid_on_idx" ON "provider_costs" USING btree ("paid_on");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_institute_jobs_slug_key" ON "provider_institute_jobs" USING btree ("slug");--> statement-breakpoint
ALTER TABLE "support_requests" ADD CONSTRAINT "support_requests_topic_valid" CHECK ("support_requests"."topic" IN ('question', 'problem', 'training', 'data', 'website'));
--> statement-breakpoint
CREATE TRIGGER provider_institute_jobs_set_updated_at BEFORE UPDATE ON provider_institute_jobs FOR EACH ROW EXECUTE FUNCTION set_updated_at();
