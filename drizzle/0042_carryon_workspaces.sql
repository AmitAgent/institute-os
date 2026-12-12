CREATE TABLE "ai_budgets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"monthly_limit_micro_usd" bigint DEFAULT 0 NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_budgets_workspace_key" UNIQUE("tenant_id","workspace_id"),
	CONSTRAINT "ai_budgets_limit_valid" CHECK ("ai_budgets"."monthly_limit_micro_usd" BETWEEN 0 AND 1000000000)
);
--> statement-breakpoint
CREATE TABLE "carryon_branding_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"display_name" text NOT NULL,
	"teacher_name" text,
	"address" text,
	"contact_phone" text,
	"contact_email" text,
	"website_url" text,
	"social_links" text[] DEFAULT '{}'::text[] NOT NULL,
	"standard_description" text,
	"disclaimer" text,
	"default_language" text DEFAULT 'en' NOT NULL,
	"default_hashtags" text[] DEFAULT '{}'::text[] NOT NULL,
	"playlist_preferences" text,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carryon_branding_profiles_workspace_key" UNIQUE("tenant_id","workspace_id"),
	CONSTRAINT "carryon_branding_profiles_name_valid" CHECK (char_length(btrim("carryon_branding_profiles"."display_name")) BETWEEN 1 AND 120),
	CONSTRAINT "carryon_branding_profiles_lengths_valid" CHECK (("carryon_branding_profiles"."teacher_name" IS NULL OR char_length("carryon_branding_profiles"."teacher_name") BETWEEN 1 AND 120)
        AND ("carryon_branding_profiles"."address" IS NULL OR char_length("carryon_branding_profiles"."address") BETWEEN 1 AND 500)
        AND ("carryon_branding_profiles"."contact_phone" IS NULL OR char_length("carryon_branding_profiles"."contact_phone") BETWEEN 1 AND 40)
        AND ("carryon_branding_profiles"."contact_email" IS NULL OR char_length("carryon_branding_profiles"."contact_email") BETWEEN 3 AND 254)
        AND ("carryon_branding_profiles"."website_url" IS NULL OR char_length("carryon_branding_profiles"."website_url") BETWEEN 1 AND 500)
        AND ("carryon_branding_profiles"."standard_description" IS NULL OR char_length("carryon_branding_profiles"."standard_description") BETWEEN 1 AND 3000)
        AND ("carryon_branding_profiles"."disclaimer" IS NULL OR char_length("carryon_branding_profiles"."disclaimer") BETWEEN 1 AND 1000)
        AND ("carryon_branding_profiles"."playlist_preferences" IS NULL OR char_length("carryon_branding_profiles"."playlist_preferences") BETWEEN 1 AND 1000)),
	CONSTRAINT "carryon_branding_profiles_lists_valid" CHECK (cardinality("carryon_branding_profiles"."social_links") <= 10 AND cardinality("carryon_branding_profiles"."default_hashtags") <= 15),
	CONSTRAINT "carryon_branding_profiles_language_valid" CHECK ("carryon_branding_profiles"."default_language" IN ('en', 'hi'))
);
--> statement-breakpoint
CREATE TABLE "carryon_channel_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"shorts_enabled" boolean DEFAULT true NOT NULL,
	"long_form_enabled" boolean DEFAULT true NOT NULL,
	"live_enabled" boolean DEFAULT true NOT NULL,
	"default_visibility" text DEFAULT 'private' NOT NULL,
	"review_required" boolean DEFAULT true NOT NULL,
	"topics" text,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carryon_channel_settings_workspace_key" UNIQUE("tenant_id","workspace_id"),
	CONSTRAINT "carryon_channel_settings_visibility_valid" CHECK ("carryon_channel_settings"."default_visibility" IN ('private', 'unlisted')),
	CONSTRAINT "carryon_channel_settings_review_required" CHECK ("carryon_channel_settings"."review_required" = true),
	CONSTRAINT "carryon_channel_settings_topics_valid" CHECK ("carryon_channel_settings"."topics" IS NULL OR char_length("carryon_channel_settings"."topics") BETWEEN 1 AND 2000)
);
--> statement-breakpoint
CREATE TABLE "carryon_workspaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text DEFAULT 'institute' NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carryon_workspaces_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "carryon_workspaces_tenant_kind_key" UNIQUE("tenant_id","kind"),
	CONSTRAINT "carryon_workspaces_kind_valid" CHECK ("carryon_workspaces"."kind" IN ('institute')),
	CONSTRAINT "carryon_workspaces_name_valid" CHECK (char_length(btrim("carryon_workspaces"."name")) BETWEEN 1 AND 120),
	CONSTRAINT "carryon_workspaces_status_valid" CHECK ("carryon_workspaces"."status" IN ('active', 'paused'))
);
--> statement-breakpoint
ALTER TABLE "ai_budgets" ADD CONSTRAINT "ai_budgets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_budgets" ADD CONSTRAINT "ai_budgets_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_budgets" ADD CONSTRAINT "ai_budgets_workspace_fk" FOREIGN KEY ("tenant_id","workspace_id") REFERENCES "public"."carryon_workspaces"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_branding_profiles" ADD CONSTRAINT "carryon_branding_profiles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_branding_profiles" ADD CONSTRAINT "carryon_branding_profiles_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_branding_profiles" ADD CONSTRAINT "carryon_branding_profiles_workspace_fk" FOREIGN KEY ("tenant_id","workspace_id") REFERENCES "public"."carryon_workspaces"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_channel_settings" ADD CONSTRAINT "carryon_channel_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_channel_settings" ADD CONSTRAINT "carryon_channel_settings_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_channel_settings" ADD CONSTRAINT "carryon_channel_settings_workspace_fk" FOREIGN KEY ("tenant_id","workspace_id") REFERENCES "public"."carryon_workspaces"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_workspaces" ADD CONSTRAINT "carryon_workspaces_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_workspaces" ADD CONSTRAINT "carryon_workspaces_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE TRIGGER carryon_workspaces_set_updated_at BEFORE UPDATE ON carryon_workspaces FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER carryon_channel_settings_set_updated_at BEFORE UPDATE ON carryon_channel_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER carryon_branding_profiles_set_updated_at BEFORE UPDATE ON carryon_branding_profiles FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER ai_budgets_set_updated_at BEFORE UPDATE ON ai_budgets FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE FUNCTION carryon_workspaces_guard() RETURNS trigger AS $$
BEGIN
  -- A CarryON workspace is never deleted and never moves to another institute or kind (Phase 29A, ADR-0036).
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'CarryON workspaces are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.tenant_id, NEW.kind, NEW.created_by_user_id, NEW.created_at) IS DISTINCT FROM (OLD.tenant_id, OLD.kind, OLD.created_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a CarryON workspace keeps its institute, kind and creator' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER carryon_workspaces_guard BEFORE UPDATE OR DELETE ON carryon_workspaces FOR EACH ROW EXECUTE FUNCTION carryon_workspaces_guard();
