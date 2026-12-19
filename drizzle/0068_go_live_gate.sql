CREATE TABLE "institute_feature_flags" (
	"tenant_id" uuid NOT NULL,
	"key" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"changed_by_user_id" uuid NOT NULL,
	"changed_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "institute_feature_flags_pkey" PRIMARY KEY("tenant_id","key"),
	CONSTRAINT "institute_feature_flags_key_valid" CHECK ("institute_feature_flags"."key" ~ '^[a-z][a-z_]{1,29}\.[a-z][a-z_]{1,39}$')
);
--> statement-breakpoint
CREATE TABLE "ops_heartbeats" (
	"key" text PRIMARY KEY NOT NULL,
	"last_seen_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"runs" integer DEFAULT 1 NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "ops_heartbeats_key_valid" CHECK ("ops_heartbeats"."key" IN ('cron.jobs', 'worker.render')),
	CONSTRAINT "ops_heartbeats_detail_valid" CHECK (jsonb_typeof("ops_heartbeats"."detail") = 'object' AND pg_column_size("ops_heartbeats"."detail") <= 2048)
);
--> statement-breakpoint
ALTER TABLE "institute_feature_flags" ADD CONSTRAINT "institute_feature_flags_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "institute_feature_flags" ADD CONSTRAINT "institute_feature_flags_changed_by_user_id_users_id_fk" FOREIGN KEY ("changed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;