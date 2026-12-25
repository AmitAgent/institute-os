ALTER TABLE "assistant_settings" ADD COLUMN "teacher_assistant" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD COLUMN "student_assistant" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD COLUMN "role_daily_limit" integer DEFAULT 20 NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_usage" ADD COLUMN "audience" text;--> statement-breakpoint
ALTER TABLE "assistant_usage" ADD COLUMN "step" text;--> statement-breakpoint
ALTER TABLE "assistant_usage" ADD COLUMN "screen_keys" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
CREATE INDEX "assistant_usage_role_day_idx" ON "assistant_usage" USING btree ("tenant_id","user_id","created_at") WHERE step = 'choose';--> statement-breakpoint
ALTER TABLE "assistant_settings" ADD CONSTRAINT "assistant_settings_role_limit_valid" CHECK ("assistant_settings"."role_daily_limit" BETWEEN 1 AND 200);--> statement-breakpoint
ALTER TABLE "assistant_usage" ADD CONSTRAINT "assistant_usage_role_valid" CHECK (("assistant_usage"."audience" IS NULL) = ("assistant_usage"."step" IS NULL) AND ("assistant_usage"."audience" IS NULL OR "assistant_usage"."audience" IN ('teacher', 'student')) AND ("assistant_usage"."step" IS NULL OR "assistant_usage"."step" IN ('choose', 'answer')));--> statement-breakpoint
ALTER TABLE "assistant_usage" ADD CONSTRAINT "assistant_usage_screens_valid" CHECK (cardinality("assistant_usage"."screen_keys") <= 3 AND array_to_string("assistant_usage"."screen_keys", ',', '?') ~ '^([a-z0-9-]{1,60}(,[a-z0-9-]{1,60}){0,2})?$' AND ("assistant_usage"."audience" IS NOT NULL OR cardinality("assistant_usage"."screen_keys") = 0));