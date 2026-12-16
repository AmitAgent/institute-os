CREATE TABLE "carryon_content_projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"content_type" text NOT NULL,
	"topic" text NOT NULL,
	"class_label" text,
	"subject" text,
	"chapter" text,
	"language" text DEFAULT 'en' NOT NULL,
	"notes" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"current_version" integer DEFAULT 0 NOT NULL,
	"approved_version" integer,
	"approved_by_user_id" uuid,
	"approved_at" timestamp (3) with time zone,
	"thumbnail_brief" text,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carryon_content_projects_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "carryon_content_projects_type_valid" CHECK ("carryon_content_projects"."content_type" IN ('long_form', 'short', 'live')),
	CONSTRAINT "carryon_content_projects_status_valid" CHECK ("carryon_content_projects"."status" IN ('draft', 'ai_generated', 'needs_review', 'approved')),
	CONSTRAINT "carryon_content_projects_text_valid" CHECK (char_length(btrim("carryon_content_projects"."topic")) BETWEEN 1 AND 200
        AND ("carryon_content_projects"."class_label" IS NULL OR char_length("carryon_content_projects"."class_label") BETWEEN 1 AND 60)
        AND ("carryon_content_projects"."subject" IS NULL OR char_length("carryon_content_projects"."subject") BETWEEN 1 AND 80)
        AND ("carryon_content_projects"."chapter" IS NULL OR char_length("carryon_content_projects"."chapter") BETWEEN 1 AND 200)
        AND ("carryon_content_projects"."notes" IS NULL OR char_length("carryon_content_projects"."notes") BETWEEN 1 AND 2000)
        AND ("carryon_content_projects"."thumbnail_brief" IS NULL OR char_length("carryon_content_projects"."thumbnail_brief") BETWEEN 1 AND 2000)
        AND "carryon_content_projects"."language" IN ('en', 'hi')),
	CONSTRAINT "carryon_content_projects_versions_valid" CHECK ("carryon_content_projects"."current_version" >= 0 AND ("carryon_content_projects"."status" = 'draft') = ("carryon_content_projects"."current_version" = 0)),
	CONSTRAINT "carryon_content_projects_approval_valid" CHECK (("carryon_content_projects"."status" = 'approved') = ("carryon_content_projects"."approved_version" IS NOT NULL AND "carryon_content_projects"."approved_by_user_id" IS NOT NULL AND "carryon_content_projects"."approved_at" IS NOT NULL)
        AND ("carryon_content_projects"."approved_version" IS NULL OR "carryon_content_projects"."approved_version" = "carryon_content_projects"."current_version"))
);
--> statement-breakpoint
CREATE TABLE "carryon_metadata_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"source" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"hashtags" text[] DEFAULT '{}'::text[] NOT NULL,
	"playlist_suggestions" text[] DEFAULT '{}'::text[] NOT NULL,
	"usage_id" uuid,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "carryon_metadata_drafts_version_key" UNIQUE("tenant_id","project_id","version"),
	CONSTRAINT "carryon_metadata_drafts_source_valid" CHECK ("carryon_metadata_drafts"."source" IN ('ai', 'edit') AND ("carryon_metadata_drafts"."source" = 'ai') = ("carryon_metadata_drafts"."usage_id" IS NOT NULL)),
	CONSTRAINT "carryon_metadata_drafts_text_valid" CHECK ("carryon_metadata_drafts"."version" >= 1
        AND char_length(btrim("carryon_metadata_drafts"."title")) BETWEEN 1 AND 100
        AND char_length("carryon_metadata_drafts"."description") BETWEEN 1 AND 5000
        AND "carryon_metadata_drafts"."title" !~ '[<>]' AND "carryon_metadata_drafts"."description" !~ '[<>]'),
	CONSTRAINT "carryon_metadata_drafts_lists_valid" CHECK (cardinality("carryon_metadata_drafts"."tags") <= 60 AND cardinality("carryon_metadata_drafts"."hashtags") <= 15 AND cardinality("carryon_metadata_drafts"."playlist_suggestions") <= 5)
);
--> statement-breakpoint
ALTER TABLE "carryon_content_projects" ADD CONSTRAINT "carryon_content_projects_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_content_projects" ADD CONSTRAINT "carryon_content_projects_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_content_projects" ADD CONSTRAINT "carryon_content_projects_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_content_projects" ADD CONSTRAINT "carryon_content_projects_workspace_fk" FOREIGN KEY ("tenant_id","workspace_id") REFERENCES "public"."carryon_workspaces"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_metadata_drafts" ADD CONSTRAINT "carryon_metadata_drafts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_metadata_drafts" ADD CONSTRAINT "carryon_metadata_drafts_usage_id_ai_usage_logs_id_fk" FOREIGN KEY ("usage_id") REFERENCES "public"."ai_usage_logs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_metadata_drafts" ADD CONSTRAINT "carryon_metadata_drafts_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "carryon_metadata_drafts" ADD CONSTRAINT "carryon_metadata_drafts_project_fk" FOREIGN KEY ("tenant_id","project_id") REFERENCES "public"."carryon_content_projects"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "carryon_content_projects_list_idx" ON "carryon_content_projects" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE TRIGGER carryon_content_projects_set_updated_at BEFORE UPDATE ON carryon_content_projects FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE FUNCTION carryon_content_projects_guard() RETURNS trigger AS $$
BEGIN
  -- Content projects are history (Phase 31, ADR-0038): never deleted, and a project keeps its institute, workspace,
  -- content type and creator. Versions only go up.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'content projects are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.tenant_id, NEW.workspace_id, NEW.content_type, NEW.created_by_user_id, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.workspace_id, OLD.content_type, OLD.created_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a content project keeps its institute, workspace, type and creator' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.current_version < OLD.current_version THEN
    RAISE EXCEPTION 'metadata versions only go up' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER carryon_content_projects_guard BEFORE UPDATE OR DELETE ON carryon_content_projects FOR EACH ROW EXECUTE FUNCTION carryon_content_projects_guard();--> statement-breakpoint
CREATE FUNCTION carryon_metadata_drafts_guard() RETURNS trigger AS $$
BEGIN
  -- A metadata version never changes and is never deleted (Phase 31): an edit is a new version.
  RAISE EXCEPTION 'metadata versions never change' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER carryon_metadata_drafts_guard BEFORE UPDATE OR DELETE ON carryon_metadata_drafts FOR EACH ROW EXECUTE FUNCTION carryon_metadata_drafts_guard();
